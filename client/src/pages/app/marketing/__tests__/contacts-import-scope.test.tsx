// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getTabContextSnapshot, setTabTenantId } from "@/lib/tabContext";

vi.mock("@/hooks/use-toast",()=>({useToast:()=>({toast:vi.fn()})}));
vi.mock("@/components/layout/AppLayout",()=>({default:({children}:any)=><div>{children}</div>}));
import { CsvContactImportDialog } from "../contacts";
const rows=[{"Email 1":"person@example.test","Email subscriber status":"Unsubscribed",ZB_Status:"abuse",
  ZB_Validation_Timestamp:"2025-09-27","Last Activity":"Email campaign bounced"}];
const preview={
  tenantDomain:"workspace-a.test",previewToken:"signed-preview",summary:{total:1,unsubscribed:1,held:1,protected:1,skipped:0,buckets:{unsubscribed:1}},
  rows:[{row:2,identity:{email:"person@example.test",firstName:"Example",lastName:"Person"},
    evidence:{subscription:"Unsubscribed",validationStatus:"abuse",validationDate:"2025-09-27",activity:"Email campaign bounced"},
    holds:["abuse","historical_bounce"],unsubscribe:true,eligibility:"globally_unsubscribed"}],
};
let fetchMock: ReturnType<typeof vi.fn>;
const response=(data:any)=>({ok:true,json:async()=>data});
function mount(onClose=vi.fn()) {
  const onImported=vi.fn();
  return {onClose,onImported,...render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}>
    <CsvContactImportDialog data={{fileName:"source.csv",rows,scope:getTabContextSnapshot()}} onClose={onClose} onImported={onImported}/>
  </QueryClientProvider>)};
}
beforeEach(()=>{
  sessionStorage.clear();setTabTenantId("workspace-a");
  fetchMock=vi.fn().mockResolvedValue(response(preview));vi.stubGlobal("fetch",fetchMock);
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe("CSV preview workspace isolation",()=>{
  it("requires preview, recognizes Wix email, and shows source evidence and exact destination",async()=>{
    fetchMock.mockResolvedValueOnce(response(preview)).mockResolvedValueOnce(response({
      created:1,updated:0,skipped:0,failed:0,protections:{protected:1},errors:[],
    }));
    const {onImported}=mount();
    expect((screen.getByRole("button",{name:/Confirm import/}) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button",{name:"Preview protections"}));
    await screen.findByText("Destination workspace: workspace-a.test");
    expect(screen.getByText("person@example.test",{exact:false})).toBeTruthy();
    expect(screen.getByText("abuse · 2025-09-27")).toBeTruthy();
    const payload=JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.mapping.email).toBe("Email 1");
    expect(payload.rows[0].ZB_Status).toBe("abuse");
    fireEvent.click(screen.getByRole("button",{name:"Confirm import to workspace-a.test"}));
    await waitFor(()=>expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(()=>expect(onImported).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).previewToken).toBe("signed-preview");
    expect(fetchMock.mock.calls[1][1].headers["X-Active-Tenant-Id"]).toBe("workspace-a");
  });
  it("closes and disables stale confirmation on an actual workspace switch without rerendering",async()=>{
    const {onClose}=mount();
    fireEvent.click(screen.getByRole("button",{name:"Preview protections"}));
    await screen.findByText("Destination workspace: workspace-a.test");
    act(()=>setTabTenantId("workspace-b"));
    expect(onClose).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:/Confirm import/}));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Destination workspace: workspace-a.test")).toBeNull();
  });
  it("discards a late preview response even after switching away and back",async()=>{
    let resolve!: (value:any)=>void;
    fetchMock.mockReturnValueOnce(new Promise(r=>{resolve=r;}));
    mount();
    fireEvent.click(screen.getByRole("button",{name:"Preview protections"}));
    await waitFor(()=>expect(fetchMock).toHaveBeenCalledTimes(1));
    act(()=>{setTabTenantId("workspace-b");setTabTenantId("workspace-a");});
    await act(async()=>{resolve(response(preview));});
    expect(screen.queryByText("Destination workspace: workspace-a.test")).toBeNull();
    expect((screen.getByRole("button",{name:/Confirm import/}) as HTMLButtonElement).disabled).toBe(true);
  });
  it("rejects a queued request when the workspace switches before it starts",async()=>{
    mount();
    await act(async()=>{
      fireEvent.click(screen.getByRole("button",{name:"Preview protections"}));
      setTabTenantId("workspace-b");
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
