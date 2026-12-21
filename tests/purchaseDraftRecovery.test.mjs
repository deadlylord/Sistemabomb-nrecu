import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {openBatchDraft, productCost} from '../services/purchaseBatchDraft.ts';
const data = new Map();
globalThis.localStorage = {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
const entry=(quantity,cost)=>({quantity,cost,price:'110000'});
const top={id:'1',productName:'Top',supplier:'Marca',categoryId:'cat',isNew:true,storeEntries:{metro:entry('2','30000'),divino:entry('3','25000'),porvenir:entry('1','27000')}};
const draft={batchItems:[top,{...top,id:'2',productName:'Body'}],activeStoreIds:['metro','divino','porvenir'],globalSupplier:'Proveedor',interrupted:false};
const open=(company='co',user='one')=>openBatchDraft(company,user,draft.activeStoreIds);
test('Costo de la referencia según cantidades y costos por tienda activa',()=>{
 assert.equal(productCost(top,draft.activeStoreIds),162000);
 assert.equal(productCost(top,['metro','divino']),135000);
 assert.equal(productCost(top,['otra']),0);
});
test('Cierre y recuperación por usuario y empresa, sin sobrescribir otra pestaña',()=>{
 data.clear();
 const a=open(), b=open();
 assert.ok(a.save(draft));
 assert.deepEqual(open().draft,draft);
 assert.equal(open('co','two').draft,null);
 assert.equal(open('other').draft,null);
 assert.equal(b.save({...draft,batchItems:[]}),false);
 assert.equal(openBatchDraft('co','one',['metro']).draft,null);
 assert.ok(a.save({...draft,batchItems:[]}));
 assert.equal(open().draft,null);
});
test('Avisa si falla el almacenamiento',()=>{
 const original=localStorage.setItem;
 try {localStorage.setItem=()=>{throw Error('quota')};assert.equal(open().save(draft),false)}
 finally {localStorage.setItem=original}
});
test('Una compra confirmada sale del borrador aunque la siguiente falle',async()=>{
 data.clear();
 const source=await readFile(new URL('../components/PurchasesView.tsx',import.meta.url),'utf8');
 const body=source.slice(source.indexOf('  const handleProcessBatch ='),source.indexOf('  const filteredPurchases ='));
 let pending=draft.batchItems;
 const scope={...draft,processingBatch:{current:false},localBatch:open(),setDraftError:()=>{},setInterrupted:()=>{},setIsProcessingBatch:()=>{},setBatchItems:fn=>pending=fn(pending),warehouseAccess:null,alert:()=>{},
 onMultiStorePurchase:async ({productInfo})=>{
   if(productInfo.name==='Body')throw Error('fallo simulado');
   return [{id:'ok'}];
 }};
 await new Function(...Object.keys(scope),stripTypeScriptTypes(body)+'\nreturn handleProcessBatch()')(...Object.values(scope));
 assert.deepEqual(pending.map(i=>i.id),['2']);
 assert.deepEqual(open().draft.batchItems,pending);
 assert.equal(open().draft.interrupted,true);
});
