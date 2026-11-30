import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import pg from "pg";

test.use({ launchOptions: { executablePath: execFileSync("which", ["chromium"]).toString().trim(), args: ["--no-sandbox"] } });
test.skip(!process.env.DATABASE_URL, "Requires the migrated development database");

// Real isolated development user/content and real list/detail/approval APIs.
// All delivery endpoints are blocked at the browser boundary. No email is sent.
test("newsletter management, separate approval, focused editing and cancelled delivery", async ({ page }) => {
  test.setTimeout(120000);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const userId = randomUUID(), tenantId = randomUUID(), marketId = randomUUID(), listId = randomUUID();
  const domain = `newsletter-ui-${randomUUID()}.invalid`;
  const email = `editor@${domain}`, password = randomBytes(24).toString("hex");
  const ids = Array.from({ length: 30 }, () => randomUUID());
  let sendAttempts = 0, audienceWrites = 0;
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  try {
    await pool.query(`INSERT INTO users(id,email,password,name,company,avatar,role,email_verified,job_title,industry,company_size,country)
      VALUES($1,$2,$3,'Newsletter fixture',$4,'','Domain Admin',true,'Editor','Software','1-10','US')`,
    [userId, email, await bcrypt.hash(password, 4), domain]);
    await pool.query(`INSERT INTO tenants(id,domain,name,plan,status,mailing_address) VALUES($1,$2,'Newsletter fixtures','enterprise','active','1 Fixture Road')`, [tenantId, domain]);
    await pool.query(`INSERT INTO markets(id,tenant_id,name,is_default,created_by) VALUES($1,$2,'Newsletter test market',true,$3)`, [marketId, tenantId, userId]);
    await pool.query(`INSERT INTO company_profiles(user_id,tenant_domain,market_id,company_name,website_url)
      VALUES($1,$2,$3,'Newsletter fixture company','https://example.invalid')`, [userId, domain, marketId]);
    await pool.query(`INSERT INTO email_recipient_lists(id,tenant_domain,market_id,name,created_by) VALUES($1,$2,$3,'Fixture recipients',$4)`, [listId, domain, marketId, userId]);
    for (const [firstName, address] of [
      ["Missing address", null], ["Empty address", ""], ["Whitespace address", "   "],
      ["Usable address", " Mixed@Example.test "],
    ]) {
      await pool.query("INSERT INTO marketing_contacts(tenant_domain,first_name,email) VALUES($1,$2,$3)", [domain, firstName, address]);
    }
    for (let i = 0; i < ids.length; i++) {
      await pool.query(`INSERT INTO generated_emails(id,tenant_domain,market_id,subject,html_body,text_body,label,status,created_by,created_at)
        VALUES($1,$2,$3,$4,'<p>Reviewed fixture body</p>','Reviewed fixture body','Monthly','draft',$5,'2024-01-01'::timestamp + $6 * interval '1 day')`,
      [ids[i], domain, marketId, `Fixture ${String(i + 1).padStart(2, "0")}`, userId, i]);
    }
    await page.route("**/api/generated-emails/*/send", route => {
      sendAttempts++;
      return route.fulfill({ status: 409, json: { error: "Real delivery is disabled in this test." } });
    });
    await page.route("**/api/changelog/whats-new", route => route.fulfill({ json: null }));
    await page.addInitScript(({ tenantId, marketId }) => {
      sessionStorage.setItem("orbit.activeTenantId", tenantId);
      sessionStorage.setItem("orbit.activeMarketId", marketId);
    }, { tenantId, marketId });
    page.on("request", req => {
      if (req.method() === "POST" && /\/api\/marketing-segments(?:\/[^/]+\/members)?$/.test(new URL(req.url()).pathname)) audienceWrites++;
    });
    expect((await page.request.post("/api/login", { data: { email, password } })).ok()).toBe(true);
    const listResponse = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === "/api/email/saved" && url.searchParams.get("page") === "1";
    });
    await page.goto("/app/marketing/email-newsletters");
    const summary = await (await listResponse).json();
    expect(summary.items).toHaveLength(25);
    expect(summary.total).toBe(30);
    expect(summary.items[0]).not.toHaveProperty("htmlBody");
    await expect(page.getByTestId(`card-email-${ids[29]}`)).toBeVisible();
    await expect(page.getByTestId("button-generate-email")).toHaveCount(0);

    // List navigation preserves filters while the focused creation view is open.
    await page.getByTestId("input-newsletter-search").fill("Fixture 28");
    await expect(page.getByTestId(`card-email-${ids[27]}`)).toBeVisible();
    await expect(page.locator('[data-testid^="card-email-"]')).toHaveCount(1);
    await page.getByTestId("button-new-newsletter").click();
    await expect(page.getByTestId("button-generate-email")).toBeVisible();
    await expect(page.getByTestId("input-newsletter-search")).toHaveCount(0);
    await page.getByTestId("button-newsletter-management").click();
    await expect(page.getByTestId("input-newsletter-search")).toHaveValue("Fixture 28");

    // Cancelling approval leaves the draft unchanged; confirming never sends.
    await page.getByTestId(`button-approve-email-${ids[27]}`).click();
    await expect(page.getByRole("alertdialog")).toContainText("This does not send it");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    expect((await pool.query("SELECT status FROM generated_emails WHERE id=$1", [ids[27]])).rows[0].status).toBe("draft");
    await page.getByTestId(`button-approve-email-${ids[27]}`).click();
    const approval = page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/api/email/saved/${ids[27]}`));
    await page.getByRole("alertdialog").getByRole("button", { name: "Approve", exact: true }).click();
    expect((await approval).ok()).toBe(true);
    await expect(page.getByTestId(`button-approve-email-${ids[27]}`)).toHaveCount(0);
    expect(sendAttempts).toBe(0);

    // Editor approval saves the reviewed edits, rather than approving stale copy.
    await page.getByTestId("input-newsletter-search").fill("Fixture 27");
    await page.getByTestId(`button-edit-email-${ids[26]}`).click();
    await page.getByTestId("input-edit-email-subject").fill("Reviewed newsletter");
    await page.getByTestId("input-edit-email-body").fill("Edited and reviewed body.");
    await page.getByTestId("button-approve-from-editor").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Approve", exact: true }).click();
    await expect.poll(async () => (await pool.query("SELECT status FROM generated_emails WHERE id=$1", [ids[26]])).rows[0].status).toBe("approved");
    expect((await pool.query("SELECT subject,text_body FROM generated_emails WHERE id=$1", [ids[26]])).rows[0])
      .toEqual({ subject: "Reviewed newsletter", text_body: "Edited and reviewed body." });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("input-edit-email-subject")).toBeHidden();

    // Bulk confirmation is an Orbit dialog and Cancel does no preparation work.
    await page.getByTestId("input-newsletter-search").fill("Fixture 28");
    await page.getByTestId(`button-send-email-${ids[27]}`).click();
    const sendDialog = page.getByRole("dialog", { name: "Send email", exact: true });
    // Real authenticated contact results include null, empty and whitespace
    // emails. Neither test nor campaign mode may offer them as recipients.
    for (const mode of ["test", "contacts"]) {
      await page.getByTestId(`button-send-mode-${mode}`).click();
      await expect(sendDialog.getByText("No email address — cannot receive email")).toHaveCount(3);
      for (const name of ["Missing address", "Empty address", "Whitespace address"]) {
        await expect(sendDialog.locator("label").filter({ hasText: name }).getByRole("checkbox")).toBeDisabled();
      }
      await sendDialog.locator("label").filter({ hasText: "Usable address" }).getByRole("checkbox").click();
      await expect(page.getByTestId("button-confirm-send")).toBeEnabled();
      if (mode === "test") {
        await sendDialog.getByLabel("Additional test addresses").fill("mixed@example.test");
        await sendDialog.getByRole("button", { name: "Add", exact: true }).click();
        await expect(sendDialog.getByText("1/10 total test recipients").first()).toBeVisible();
      }
    }
    await page.getByTestId("button-send-mode-list").click();
    await page.getByTestId("select-recipient-list").click();
    await page.getByRole("option", { name: /Fixture recipients/ }).click();
    await page.getByTestId("button-confirm-send").click();
    await expect(page.getByRole("alertdialog")).toContainText("Confirm campaign delivery");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    expect(sendAttempts).toBe(0);
    expect(audienceWrites).toBe(0);
    await page.getByRole("dialog", { name: "Send email", exact: true }).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Send email", exact: true })).toBeHidden();

    // Desktop and phone management layout, using the real signed-in fixture.
    await page.getByTestId("input-newsletter-search").fill("");
    await expect(page.locator('[data-testid^="card-email-"]')).toHaveCount(25);
    const scrollPosition = await page.getByTestId(`card-email-${ids[29]}`).evaluate(card => {
      let parent = card.parentElement;
      while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
      if (!parent) throw new Error("Newsletter scroll container is missing.");
      parent.scrollTop = 450;
      return parent.scrollTop;
    });
    expect(scrollPosition).toBeGreaterThan(0);
    // Invoke navigation without Playwright scrolling the top button into view,
    // which would overwrite the list position being verified.
    await page.getByTestId("button-new-newsletter").evaluate(button => button.click());
    await page.getByTestId("button-newsletter-management").click();
    await expect.poll(() => page.getByTestId(`card-email-${ids[29]}`).evaluate(card => {
      let parent = card.parentElement;
      while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
      return parent?.scrollTop;
    })).toBe(scrollPosition);
    await page.screenshot({ path: "test-results/newsletter-desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileCard = page.getByTestId(`card-email-${ids[29]}`);
    await mobileCard.scrollIntoViewIfNeeded();
    const cardBounds = await mobileCard.boundingBox();
    const deleteBounds = await page.getByTestId(`button-delete-email-${ids[29]}`).boundingBox();
    expect(cardBounds).not.toBeNull();
    expect(deleteBounds).not.toBeNull();
    expect(deleteBounds!.x + deleteBounds!.width).toBeLessThanOrEqual(cardBounds!.x + cardBounds!.width);
    await page.screenshot({ path: "test-results/newsletter-mobile.png" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // The oldest saved item is off the first page, but its deep link still opens.
    await page.goto(`/app/marketing/email-newsletters?emailId=${ids[0]}`);
    await expect(page.getByTestId("text-view-email-subject")).toHaveText("Fixture 01");
    await expect(page.getByTestId("view-email-text")).toContainText("Reviewed fixture body");
    expect(pageErrors).toEqual([]);
    expect(sendAttempts).toBe(0);
  } finally {
    await pool.query("DELETE FROM marketing_contacts WHERE tenant_domain=$1", [domain]);
    await pool.query("DELETE FROM generated_emails WHERE tenant_domain=$1", [domain]);
    await pool.query("DELETE FROM email_recipient_lists WHERE tenant_domain=$1", [domain]);
    await pool.query("DELETE FROM company_profiles WHERE tenant_domain=$1", [domain]);
    await pool.query("DELETE FROM markets WHERE tenant_id=$1", [tenantId]);
    await pool.query("DELETE FROM users WHERE id=$1", [userId]);
    await pool.query("DELETE FROM tenants WHERE id=$1", [tenantId]);
    await pool.end();
  }
});
