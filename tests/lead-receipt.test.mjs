import assert from 'node:assert/strict';
import test from 'node:test';
import { readLeadReceipt, createReceiptRecorder } from '../src/lib/lead-receipt.mjs';

function res(status, body, malformed = false) {
  return { ok: status >= 200 && status < 300, status, async json(){ if(malformed) throw Error('bad JSON'); return body; } };
}
const id = '12345678-1234-1234-1234-123456789abc';
test('only verified live Worker receipts count', async () => {
  assert.equal(await readLeadReceipt(res(201,{ok:true,id,count:1})),id);
  assert.equal(await readLeadReceipt(res(201,{ok:true,id:'1790000000000-ab12cd34',count:2})),'1790000000000-ab12cd34');
  for (const r of [res(201,{ok:true,id:'ok',count:1}),res(201,null,true),res(201,{ok:false,id,count:1}),
      res(429,{ok:false}),res(200,{ok:true,id,count:1}),res(201,{ok:true,id,count:0}),res(201,{ok:true,id})]) {
    assert.equal(await readLeadReceipt(r),null);
  }
});
test('receipt replay survives reload, legacy attempt count stays separate', () => {
  const data = new Map([['cfwp_lead_count','19']]);
  const storage = {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
  const record = createReceiptRecorder(storage);
  assert.equal(record(id),true);
  assert.equal(record(id),false);
  assert.equal(createReceiptRecorder(storage)(id),false);
  assert.equal(createReceiptRecorder(storage)('1790000000000-ab12cd34'),true);
  assert.equal(data.get('cfwp_accepted_lead_count_v1'),'2');
  assert.equal(data.get('cfwp_lead_count'),'19');
});
test('no storage access still deduplicates within current page', () => {
  const record = createReceiptRecorder({getItem(){throw Error('no storage');},setItem(){throw Error('no storage');}});
  assert.equal(record(id),true); assert.equal(record(id),false); assert.equal(record('ok'),false);
});
