import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Entire App controller and real navigation/Developer Center; Firestore is in-memory.
// Operational screens expose their received props so isolation is checked at the boundary.
export async function developerSession({browser=false,summaries=false,verified=true,diagnostics=false,verifiedManagement=false,dailySummary=false,monthlySales=false,activitySummary=false,paymentIndex=false,monthlyChart=false,inventorySummary=false,operationalWrites=false}={}) {
  const dir = await mkdtemp(join(process.cwd(), 'tests/.developer-session-'));
  const screens = ['BusinessOverview', 'LoginView', 'DashboardView', 'PosView', 'InventoryView', 'InventoryTransferView', 'LayawayView', 'SalesView', 'PurchasesView', 'SellersView', 'StoresView', 'StockTakeHistoryView', 'CustomersView', 'SettingsView', 'PayrollView', 'RoleManagerView', 'IncidentsView', 'CeoCenterView', 'SmartAccountantView', 'FinancialReconciliationView', 'GiftVouchersView', 'TagScanningView', 'ReportsView', 'ReceiptModal', 'RecaudoReceiptModal', 'InventoryVerificationModal', 'PendingIncidentsBriefingModal'];
  const result = await build({...(summaries||diagnostics?{define:{'import.meta.env':JSON.stringify({VITE_VERIFIED_IDENTITY:summaries&&verified?'true':'false',VITE_STORE_SCOPED_LOADING:'true',VITE_APP_ENV:diagnostics?'staging':'production',VITE_DASHBOARD_SUMMARY:dailySummary?'true':'false',VITE_DASHBOARD_MONTHLY_SALES:monthlySales?'true':'false',VITE_DASHBOARD_ACTIVITY_SUMMARY:activitySummary?'true':'false',VITE_DASHBOARD_PAYMENT_INDEX:paymentIndex?'true':'false',VITE_DASHBOARD_MONTHLY_CHART:monthlyChart?'true':'false',VITE_DASHBOARD_INVENTORY_SUMMARY:inventorySummary?'true':'false'})}}:{}),bundle:true, write:false, format:'esm', platform:browser?'browser':'node', external:browser?[]:['react'], stdin:{contents:`${browser ? "export {createElement} from 'react'; export {createRoot} from 'react-dom/client';" : ''}export {default as App} from './components/App'; export {default as Header} from './components/Header'; export {default as DeveloperCenter} from './components/DeveloperCenterView'; export {View, DEFAULT_COMPANY_ID} from './types'; export {PLATFORM_OWNER_USER_ID} from './services/developerAccess'; export * from 'firebase/firestore'; export {renderedScreens} from 'screen-state'; export * as meter from './services/readDiagnostics'; ${verifiedManagement ? "export {verifiedCalls} from './services/verifiedAuth';" : ''}`, resolveDir:process.cwd()}, plugins:[{name:'session-fixtures',setup(b){
    if(summaries){b.onResolve({filter:/services\/verifiedAuth$/},()=>({path:'verified-auth',namespace:'verified'}));b.onLoad({filter:/.*/,namespace:'verified'},()=>({contents:'export const watchVerifiedIdentity=()=>()=>{}; export const loginVerified=async()=>{throw Error("unexpected login")}; export const logoutVerified=async()=>{}; export const verifiedCalls=[];export const manageVerifiedUser=async input=>{verifiedCalls.push({kind:"user",input});return{id:"created-user"}}; export const manageVerifiedPlatform=async input=>{verifiedCalls.push({kind:"platform",input});return{id:"created-platform"}};export const manageVerifiedRole=async input=>{verifiedCalls.push({kind:"role",input});return{id:"created-role"}};'}));}
    b.onResolve({filter:/^(firebase\/(firestore|auth)|\.\.\/firebase)$/}, a=>({path:a.path,namespace:'fixtures'}));
    b.onLoad({filter:/.*/,namespace:'fixtures'},a=>({contents:a.path==='../firebase' ? 'export const db={}; export const auth={};' : a.path==='firebase/auth' ? 'export const onAuthStateChanged=(_,f)=>{f({uid:"test"});return()=>{}}; export const signInAnonymously=async()=>{};' : `
      export const records=new Map(), connections=[], writes=[], deferredSnapshots=new Set();
      export const collection=(_,name)=>({name,path:name});
      export const doc=(parent,name,id)=>({name:name||parent.name,id:id||'new-id',path:(name||parent.name)+'/'+(id||'new-id')});
      export const where=(field,op,value)=>({field,op,value});
      export const documentId=()=>"__name__";export const limit=value=>({limit:value}); export const orderBy=()=>({});
      export const query=(source,...filters)=>({...source,filters});
      const document=(name,row)=>({id:row.id,data:()=>row,exists:()=>true,metadata:{fromCache:false}});
      export const snapshot=q=>q.id ? (records.get(q.name)||[]).filter(r=>r.id===q.id).map(r=>document(q.name,r))[0]||{exists:()=>false,metadata:{fromCache:false}} : {docs:(records.get(q.name)||[]).filter(r=>(q.filters||[]).every(f=>!f.field||(f.op==='in'?f.value.includes(r[f.field]):f.op==='>='?r[f.field]>=f.value:f.op==='<'?r[f.field]<f.value:f.op==='<='?r[f.field]<=f.value:r[f.field]===f.value))).map(r=>document(q.name,r)),docChanges(){return this.docs.map(doc=>({type:'added',doc}))},get empty(){return !this.docs.length}};
      export function onSnapshot(q,...callbacks){const apply=typeof callbacks[0]==='function'?callbacks[0]:callbacks[1];const error=typeof callbacks[0]==='function'?callbacks[1]:callbacks[2];const c={q,apply,error,closed:false}; connections.push(c); queueMicrotask(()=>{if(!c.closed&&!deferredSnapshots.has(q.name))apply(snapshot(q))});return()=>{c.closed=true}};
      export const getDoc=async q=>snapshot(q); export const getDocs=async q=>snapshot(q);
      export const getDocFromServer=getDoc, getDocsFromServer=getDocs;
      export const addDoc=async(ref,data)=>{writes.push({ref,data});return{id:'generated'}};
      export const setDoc=async(ref,data)=>{${operationalWrites ? 'writes.push({ref,data});' : "throw Error('unexpected write')"}}, updateDoc=setDoc, deleteDoc=setDoc;
      export const writeBatch=()=>({update:setDoc,set:setDoc,delete:setDoc,commit:async()=>{}});
      export const runTransaction=async(_,callback)=>{${operationalWrites ? 'const pending=[];const res=await callback({get:async ref=>snapshot(ref),set:(ref,data)=>pending.push({ref,data}),update:(ref,data)=>pending.push({ref,data}),delete:ref=>pending.push({ref,data:undefined})});writes.push(...pending);return res;' : "throw Error('unexpected transaction')"}};
      export const increment=value=>value, arrayUnion=(...v)=>v, deleteField=()=>{};
    `}));
    b.onResolve({filter:/^screen-state$/},()=>({path:'state',namespace:'screen-state'}));
    b.onLoad({filter:/.*/,namespace:'screen-state'},()=>({contents:'export const renderedScreens=[];'}));
    b.onResolve({filter:new RegExp('^\\./('+screens.join('|')+')$')},a=>({path:a.path.slice(2),namespace:'screen'}));
    b.onLoad({filter:/.*/,namespace:'screen'},a=>({resolveDir:process.cwd(),contents:`import React from 'react'; import {renderedScreens} from 'screen-state'; export function ${a.path}(props){renderedScreens.push({screen:${JSON.stringify(a.path)},props});return ${browser ? `React.createElement('div',{'data-screen':${JSON.stringify(a.path)}},${JSON.stringify(a.path)})` : `React.createElement('test-screen',{...props,screen:${JSON.stringify(a.path)}})`}}; export default ${a.path};`}));
    b.onResolve({filter:/storageService$/},()=>({path:'storage',namespace:'storage'}));
    b.onLoad({filter:/.*/,namespace:'storage'},()=>({contents:'export const compressImage=async file=>file.result; export const reuploadImageFromUrl=async()=>{}; export const uploadImageAndGetURL=async()=>{};'}));
  }}]});
  const path=join(dir,'app.mjs'); await writeFile(path,result.outputFiles[0].text);
  if(browser)return {path,cleanup:()=>rm(dir,{recursive:true,force:true})};
  return {...await import(pathToFileURL(path).href), cleanup:()=>rm(dir,{recursive:true,force:true})};
}

export function browserGlobals() {
  const previous = Object.fromEntries(['localStorage','window','document','alert'].map(k=>[k,globalThis[k]]));
  const values=new Map();
  globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
  globalThis.window={scrollTo(){},addEventListener(){},removeEventListener(){},confirm:()=>true};
  globalThis.document={documentElement:{style:{setProperty(){},removeProperty(){}},classList:{add(){},remove(){},toggle(){}}},addEventListener(){},removeEventListener(){}};
  globalThis.alert=message=>{throw Error(message)};
  return ()=>Object.assign(globalThis,previous);
}
