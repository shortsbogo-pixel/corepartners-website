// The actual admin script is executed against a small DOM double, without network writes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { DEFAULT_MISSION_CONFIG, validateMissionConfig, totalMax } from "../src/lib/mission-config.ts";

class Element {
  tag: string;
  children: Element[] = [];
  className = "";
  value = "";
  checked = false;
  disabled = false;
  style = {};
  classList = { toggle() {} };
  events: Record<string, (e: any) => void> = {};
  content = "";
  attrs: Record<string,string> = {};
  constructor(tag:string) { this.tag=tag; }
  get textContent():string { return this.content+this.children.map(x=>x.textContent).join(""); }
  set textContent(v:string) { this.content=String(v);this.children=[]; }
  setAttribute(k:string,v:string) { this.attrs[k]=String(v); if(k==="value")this.value=String(v); }
  addEventListener(k:string, f:(e:any)=>void) { this.events[k]=f; }
  appendChild(e:Element) { this.children.push(e);return e; }
  all(sel:string):Element[] { const match=(e:Element)=>sel.startsWith(".")?e.className.split(" ").includes(sel.slice(1)):e.tag===sel; return this.children.flatMap(e=>[...(match(e)?[e]:[]),...e.all(sel)]); }
  querySelector(sel:string) { return this.all(sel)[0]; }
  change(value:string) { this.value=value; this.events.change({target:this}); }
}
test("관리자 실제 스크립트: 행별 선택·자동 합계·저장 JSON·다시 열기",()=>{
  const initial=structuredClone(DEFAULT_MISSION_CONFIG);
  initial.lunch.enabled=false;initial.dinner.enabled=false;
  initial.postlunch.groups=[{days:[1,2,3,4,5],from:"13:00",to:"16:55",count:9,pay:4000},{days:[0,6],from:"14:00",to:"16:55",count:9,pay:6000}];
  initial.owl={enabled:true,basis:"daily",note:"",groups:[{days:[3,4],from:"20:00",to:"05:59",count:20,pay:12000},{days:[1,2],from:"20:00",to:"05:59",count:20,pay:12000},{days:[0,5,6],from:"20:00",to:"05:59",count:12,pay:8000}]};
  initial.weekly.enabled=false;
  const script=readFileSync(new URL("../public/assets/admin-mission.js", import.meta.url),"utf8");
  function load(config:unknown) {
    const ids=Object.fromEntries(["mcData","mcForm","mcEditor","mcAi","mcAiMsg","mcBanner","mcSaveMsg","mcJson","mcConfirm"].map(k=>[k,new Element("div")]));
    ids.mcData.textContent=JSON.stringify({config});
    runInNewContext(script,{document:{getElementById:(k:string)=>ids[k],createElement:(tag:string)=>new Element(tag),createTextNode:(s:string)=>{const e=new Element("text");e.textContent=s;return e;}}});
    return ids;
  }
  const ids=load(initial);
  const owl=ids.mcEditor.all(".mc-block")[3];
  assert.match(owl.querySelector(".mc-sum").textContent,/7만 2천원/);
  const selects=owl.all("select");
  assert.equal(selects.length,3);
  selects[0].change("sum");selects[1].change("sum");
  assert.match(owl.querySelector(".mc-sum").textContent,/4만 8천원/);
  assert.match(ids.mcEditor.querySelector(".mc-total").textContent,/8만원/);
  const post=ids.mcEditor.all(".mc-block")[1];
  post.all("select")[0].change("sum");
  assert.match(post.querySelector(".mc-sum").textContent,/1만 6천원/);
  post.all("select")[0].change("daily");
  // Confirmation is intentionally unchecked: no network request, but the real submit handler serializes the state.
  ids.mcForm.events.submit({preventDefault(){}});
  assert.match(ids.mcSaveMsg.textContent,/확인란/);
  const v=validateMissionConfig(JSON.parse(ids.mcJson.value));
  assert.ok(v.ok);
  assert.equal(totalMax(v.config),80000);
  const restored=load(v.config);
  const restoredOwl=restored.mcEditor.all(".mc-block")[3];
  assert.deepEqual(restoredOwl.all("select").map(e=>e.value),["sum","sum","daily"]);
  assert.match(restoredOwl.querySelector(".mc-sum").textContent,/4만 8천원/);
});
