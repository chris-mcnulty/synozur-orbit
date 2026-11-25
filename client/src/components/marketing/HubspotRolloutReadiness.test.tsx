// @vitest-environment jsdom
import React from "react";
import {act,cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {setTabTenantId} from "@/lib/tabContext";
const m=vi.hoisted(()=>({api:vi.fn(),mutations:[] as any[]}));
vi.mock("@/lib/queryClient",()=>({apiRequest:m.api}));
vi.mock("@/hooks/use-toast",()=>({useToast:()=>({toast:vi.fn()})}));
vi.mock("@tanstack/react-query",()=>({
  useQueryClient:()=>({invalidateQueries:vi.fn()}),
  useMutation:(options:any)=>{m.mutations.push(options);return {mutate:vi.fn(),isPending:false};},
  useQuery:()=>({isLoading:false,isError:false,data:{
    governed:true,mappingReady:false,category:null,subscriptionId:null,consentCheckedAt:null,
    counts:{total:0,linked:0,missingEmail:0,recoveryHeld:0,optedOut:0,unknownPermission:0,eligible:0,
      engaged:0,unengaged:0,unknownHistory:0},
    policy:{windowDays:180,minDelivered:5,applied:false},categories:[],syncJobs:[],contacts:[],
    checklist:[{key:"sender_auth",label:"Verify sender",verified:false,evidence:null,verifiedAt:null}],
  }}),
}));
import HubspotRolloutReadiness from "./HubspotRolloutReadiness";
beforeEach(()=>{sessionStorage.clear();m.mutations=[];m.api.mockReset();setTabTenantId("first");});
afterEach(cleanup);
describe("rollout evidence stays in its workspace",()=>{
  it("discards checklist drafts on an actual tenant switch without manual rerender",()=>{
    render(<HubspotRolloutReadiness isAdmin />);
    fireEvent.change(screen.getByPlaceholderText("Evidence or reference (optional)"),{target:{value:"Old workspace evidence"}});
    expect((screen.getByPlaceholderText("Evidence or reference (optional)") as HTMLTextAreaElement).value).toBe("Old workspace evidence");
    act(()=>setTabTenantId("second"));
    expect((screen.getByPlaceholderText("Evidence or reference (optional)") as HTMLTextAreaElement).value).toBe("");
  });
  it("rejects queued mutations from an old workspace before headers can follow the new tenant",async()=>{
    render(<HubspotRolloutReadiness isAdmin />);
    const old=m.mutations.slice();
    act(()=>setTabTenantId("second"));
    await expect(old[1].mutationFn("job-from-first")).rejects.toThrow("Workspace changed");
    await expect(old[2].mutationFn({key:"sender_auth",verified:true,evidence:"Old"})).rejects.toThrow("Workspace changed");
    expect(m.api).not.toHaveBeenCalled();
  });
});
