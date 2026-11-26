import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import pg from "pg";

// Isolated development fixtures. Extraction and AI outputs are deterministic at
// their HTTP boundary here; PostgreSQL integration tests exercise the workers.
test.use({ launchOptions: { executablePath: execFileSync("which", ["chromium"]).toString().trim(), args: ["--no-sandbox"] } });
test.skip(!process.env.DATABASE_URL, "Requires the migrated development database");
test("reviewed catalog → exact cross-page collection → saved rotation → draft calendar", async ({ page, baseURL }) => {
  test.setTimeout(150000);
  page.setDefaultTimeout(12000);
  page.setDefaultNavigationTimeout(45000);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const userId = randomUUID(), tenantId = randomUUID(), marketId = randomUUID(), accountId = randomUUID();
  const domain = `catalog-ui-${randomUUID()}.invalid`;
  const email = `editor@${domain}`, password = randomBytes(24).toString("hex");
  const artwork = "https://catalog-images.example/original.jpg";
  let campaignId = "";
  try {
    await pool.query(`INSERT INTO users(id,email,password,name,company,avatar,role,email_verified,job_title,industry,company_size,country) VALUES($1,$2,$3,'Catalog UI test',$4,'','Domain Admin',true,'Editor','Arts','1-10','US')`, [userId, email, await bcrypt.hash(password, 4), domain]);
    await pool.query(`INSERT INTO tenants(id,domain,name,plan,status) VALUES($1,$2,'Catalog UI fixtures','enterprise','active')`, [tenantId, domain]);
    await pool.query(`INSERT INTO markets(id,tenant_id,name,is_default,created_by) VALUES($1,$2,'Catalog test market',true,$3)`, [marketId, tenantId, userId]);
    await pool.query(`INSERT INTO company_profiles(user_id,tenant_domain,market_id,company_name,website_url) VALUES($1,$2,$3,'Catalog test company','https://catalog.example')`, [userId, domain, marketId]);
    await pool.query(`INSERT INTO social_accounts(id,tenant_domain,market_id,platform,account_name,created_by,status) VALUES($1,$2,$3,'instagram','Catalog fixture account',$4,'active')`, [accountId, domain, marketId, userId]);
    for (let i = 0; i < 26; i++) await pool.query(`INSERT INTO content_assets(tenant_domain,market_id,created_by,title,url,lead_image_url,tags)
      VALUES($1,$2,$3,$4,$5,$6,$7)`, [domain, marketId, userId, `Gas station ${String(i).padStart(2, "0")}`, `https://catalog.example/print-${i}`, artwork, JSON.stringify({ topics: ["Product", "Gas stations"], locations: ["Oregon"], seasons: ["Winter"] })]);
    await page.addInitScript(({ tenantId, marketId }) => {
      sessionStorage.setItem("orbit.activeTenantId", tenantId); sessionStorage.setItem("orbit.activeMarketId", marketId);
      sessionStorage.setItem("pagination:pageSize:content-library", "25");
    }, { tenantId, marketId });
    await page.route("https://catalog-images.example/**", route => route.fulfill({
      contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150"><rect width="200" height="150" fill="#526e67"/><text x="20" y="80" fill="white">Test artwork</text></svg>`,
    }));
    await page.route("**/api/catalog-imports", async route => {
      if (route.request().method() !== "POST") return route.continue();
      const id = randomUUID(), rowId = randomUUID();
      await pool.query(`INSERT INTO catalog_imports(id,tenant_domain,market_id,created_by) VALUES($1,$2,$3,$4)`, [id, domain, marketId, userId]);
      await pool.query(`INSERT INTO catalog_import_rows(id,import_id,url,canonical_url,status,data)
        VALUES($1,$2,'https://catalog.example/reviewed','https://catalog.example/reviewed','ready',$3)`, [rowId, id, JSON.stringify({ title: "Gas station reviewed", description: "Documented artwork description", content: "Source evidence", leadImageUrl: artwork, imageWarning: "Review the original artwork" })]);
      await route.fulfill({ status: 202, json: { id, rows: [{ id: rowId, status: "ready", url: "https://catalog.example/reviewed" }] } });
    });
    await page.route("**/rotation/generate", async route => {
      const id = route.request().url().match(/campaigns\/([^/]+)\/rotation/)![1];
      const slots = await pool.query(`SELECT * FROM campaign_rotation_slots WHERE campaign_id=$1 AND post_id IS NULL LIMIT 10`, [id]);
      for (const slot of slots.rows) {
        const asset = (await pool.query(`SELECT * FROM content_assets WHERE id=$1`, [slot.asset_id])).rows[0];
        await pool.query(`INSERT INTO generated_posts(id,campaign_id,social_account_id,tenant_domain,platform,content,source_asset_id,source_url,link_url,override_image_url,status,exact_schedule)
          VALUES($1,$2,$3,$4,'instagram','Source-grounded fixture caption',$5,$6,$6,$7,'draft',true)`, [slot.id, id, slot.social_account_id, domain, asset.id, asset.url, asset.lead_image_url]);
        await pool.query(`UPDATE campaign_rotation_slots SET status='generated',post_id=$1 WHERE id=$1`, [slot.id]);
      }
      await route.fulfill({ status: 202, json: { accepted: true } });
    });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const login = await page.request.post(`${baseURL}/api/login`, { data: { email, password } });
    expect(login.ok()).toBeTruthy();
    await page.goto("/app/marketing/content-library", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Dismiss", exact: true }).click();
    await page.getByTestId("button-catalog-batch-import").click();
    const modal = page.getByRole("dialog");
    await modal.locator("textarea").first().fill("https://catalog.example/reviewed");
    await modal.getByRole("button", { name: "Extract pages" }).click();
    await expect(modal.getByText("Review the original artwork")).toBeVisible();
    await modal.getByPlaceholder("Product, Summer collection").fill("Product, Gas stations");
    await modal.getByRole("checkbox").check();
    await modal.getByRole("button", { name: /Import.*reviewed/i }).click();
    await expect(modal).not.toBeVisible();
    await expect(page.getByRole("checkbox", { name: "Select Gas station reviewed", exact: true })).toBeVisible();
    await page.getByRole("checkbox", { name: "Select Gas station reviewed", exact: true }).check();
    const next = page.getByRole("button", { name: "Next", exact: true });
    await next.click();
    await expect(page.getByText("Showing 26-27 of 27", { exact: true })).toBeVisible();
    await page.getByRole("checkbox", { name: /^Select Gas station / }).first().check();
    await expect(page.getByText("2 selected across pages", { exact: true })).toBeVisible();
    // Exercise cross-page summary regeneration without running AI or replacing
    // any fixture's saved summary. Cancellation must not issue a request.
    const summaryRequests: string[][] = [];
    await page.route("**/api/content-assets/generate-summaries", async route => {
      summaryRequests.push(route.request().postDataJSON().assetIds);
      await route.fulfill({ json: { queued: 2 } });
    });
    await page.getByTestId("button-regenerate-selected-summaries").click();
    await expect(page.getByRole("alertdialog")).toContainText("2 selected assets");
    await page.screenshot({ path: "test-results/selected-summary-confirmation.png" });
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click();
    expect(summaryRequests).toEqual([]);
    await page.getByTestId("button-regenerate-selected-summaries").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Regenerate summaries", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toBeHidden();
    expect(summaryRequests).toHaveLength(1);
    expect(new Set(summaryRequests[0]).size).toBe(2);
    const importedAsset = (await pool.query("SELECT id FROM content_assets WHERE tenant_domain=$1 AND title='Gas station reviewed'", [domain])).rows[0];
    expect(summaryRequests[0]).toContain(importedAsset.id);
    await page.getByRole("button", { name: "Create campaign with selection" }).click();
    await page.getByTestId("input-campaign-name").fill("Gas stations selected collection");
    await page.getByTestId("button-next-to-assets").click();
    await expect(page.locator('[data-testid^="checkbox-asset-"]').getByRole("checkbox", { checked: true })).toHaveCount(2);
    await page.getByTestId("button-next-to-accounts").click();
    await page.getByTestId(`checkbox-social-${accountId}`).getByRole("checkbox").check();
    await page.getByTestId("button-next-to-schedule").click();
    await page.getByTestId("input-start-date").fill("2027-03-15");
    await page.getByTestId("input-number-of-days").fill("2");
    await page.getByText("Daily catalog rotation", { exact: true }).locator("..").locator("..").getByRole("switch").check();
    await page.getByTestId("button-create-campaign").click();
    await page.waitForURL(/\/app\/marketing\/campaigns\/[^/?]+/);
    campaignId = new URL(page.url()).pathname.split("/").pop()!;
    await expect(page.getByText("Preview only", { exact: true })).toBeVisible();
    const planBefore = (await pool.query(`SELECT rotation_plan FROM campaigns WHERE id=$1`, [campaignId])).rows[0].rotation_plan;
    expect(planBefore.assetIds).toHaveLength(2);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("Preview only", { exact: true })).toBeVisible();
    const planAfter = (await pool.query(`SELECT rotation_plan FROM campaigns WHERE id=$1`, [campaignId])).rows[0].rotation_plan;
    expect(planAfter).toEqual(planBefore);
    await page.getByRole("button", { name: /Generate.*drafts/i }).click();
    await expect(page.getByRole("button", { name: "Confirm draft dates" })).toBeEnabled();
    await page.getByRole("button", { name: "Confirm draft dates" }).click();
    await expect(page.getByText("Dates confirmed", { exact: true })).toBeVisible();
    await page.screenshot({ path: "generated-artifacts/catalog-rotation.jpg" });
    const posts = (await pool.query(`SELECT id,status,scheduled_date,source_asset_id FROM generated_posts WHERE campaign_id=$1`, [campaignId])).rows;
    expect(posts).toHaveLength(2);
    expect(posts.every(p => p.status === "draft" && p.scheduled_date && planBefore.assetIds.includes(p.source_asset_id))).toBe(true);
    await page.getByRole("tab", { name: "Social Posts", exact: true }).click();
    await page.getByTestId(`button-edit-${posts[0].id}`).click();
    await expect(page.getByTestId("edit-dialog-rotation-schedule")).toBeVisible();
    await page.getByTestId("edit-dialog-content").fill("Reviewed artwork caption");
    await page.getByTestId("edit-dialog-save").click();
    await expect(page.getByTestId("edit-dialog-save")).not.toBeVisible();
    await page.getByTestId(`button-edit-${posts[0].id}`).click();
    await page.getByTestId("edit-dialog-approve").click();
    await expect(page.getByTestId("edit-dialog-approve")).not.toBeVisible();
    const reviewed = (await pool.query(`SELECT status,scheduled_date FROM generated_posts WHERE id=$1`, [posts[0].id])).rows[0];
    expect(reviewed.status).toBe("approved");
    expect(reviewed.scheduled_date).toEqual(posts[0].scheduled_date);
    await page.goto(`/app/marketing/marketing-calendar?date=2027-03-15&post=${posts[0].id}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId(`item-calendar-${posts[0].id}`)).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Something went wrong");

    // Exercise the real selected-contact send-dialog submission contract, but
    // intercept audience creation and dispatch so this test never sends mail.
    await page.route("**/api/tenant/info", async route => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({ json: { ...data, mailingAddress: "UI fixture address", features: { ...data.features, emailNewsletters: true, directEmailDelivery: true } } });
    });
    const newsletterSummary = {
      id: "email-ui-fixture", subject: "Selected contact send fixture",
      status: "approved", stage: "approved", createdAt: new Date().toISOString(),
    };
    await page.route("**/api/email/saved?**", route => route.fulfill({
      json: { items: [newsletterSummary], total: 1, hasMore: false, page: 1, pageSize: 25 },
    }));
    await page.route("**/api/email/saved/filters", route => route.fulfill({ json: { labels: [], campaigns: [] } }));
    await page.route("**/api/email/saved/email-ui-fixture", route => route.fulfill({
      json: { ...newsletterSummary, htmlBody: "<p>Reviewed email</p>" },
    }));
    await page.route("**/api/marketing-contacts?**", route => route.fulfill({ json: {
      data: [{ id: "contact-ui-fixture", email: "reader@fixture.invalid", firstName: "Fixture", lastName: "Reader" }],
      pagination: { page: 1, totalPages: 1, total: 1 },
    } }));
    await page.route("**/api/marketing-segments", route => route.fulfill({ json: route.request().method() === "POST" ? { id: "audience-ui-fixture" } : [] }));
    await page.route("**/api/marketing-segments/audience-ui-fixture/members", async route => {
      expect(route.request().postDataJSON()).toEqual({ contactIds: ["contact-ui-fixture"] });
      await route.fulfill({ json: { added: 1 } });
    });
    await page.route("**/api/generated-emails/email-ui-fixture/send", route => route.fulfill({ json: { sentCount: 1, failedCount: 0, suppressedCount: 0 } }));
    await page.goto("/app/marketing/email-newsletters", { waitUntil: "domcontentloaded" });
    await page.getByTestId("button-send-email-email-ui-fixture").click();
    await page.getByTestId("button-send-mode-contacts").click();
    await page.getByRole("region", { name: "Choose email recipients" }).getByRole("checkbox").check();
    const sendRequest = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/api/generated-emails/email-ui-fixture/send"));
    await page.getByTestId("button-confirm-send").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm send", exact: true }).click();
    expect((await sendRequest).postDataJSON()).toMatchObject({ segmentId: "audience-ui-fixture" });
    expect(errors).toEqual([]);
  } finally {
    await pool.query(`DELETE FROM campaigns WHERE tenant_domain=$1`, [domain]);
    await pool.query(`DELETE FROM catalog_imports WHERE tenant_domain=$1`, [domain]);
    await pool.query(`DELETE FROM content_assets WHERE tenant_domain=$1`, [domain]);
    await pool.query(`DELETE FROM social_accounts WHERE tenant_domain=$1`, [domain]);
    await pool.query(`DELETE FROM content_topic_tags WHERE tenant_domain=$1`, [domain]);
    await pool.query(`DELETE FROM content_asset_categories WHERE tenant_domain=$1`, [domain]);
    await pool.query(`DELETE FROM company_profiles WHERE tenant_domain=$1`, [domain]);
    await pool.query(`DELETE FROM markets WHERE tenant_id=$1`, [tenantId]);
    await pool.query(`DELETE FROM tenants WHERE id=$1`, [tenantId]);
    await pool.query(`DELETE FROM users WHERE id=$1`, [userId]);
    await pool.end();
  }
});
