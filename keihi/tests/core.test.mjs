import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReceipt,calculate,canAutoScan,mergeScanLines,parseMedicalReceipt,validateMedical,readMedicalBackup,summarizeMedical,medicalDeduction,medicalCSV,draftFromRecord,roundRatio,apportion,validateDraft,recordFromDraft,readBackup,toCSV,summarize,findDuplicates,DEFAULT_SETTINGS,receiptTotalAmount} from '../core.js';
import {isMarkerPixel,markerCoverage,groupOCRRows} from '../ocr.js';
const fixture=()=>parseReceipt([{text:'くらしと仕事の店'},{text:'2026年11月08日'},{text:'作業用手袋 1,980',marked:true},{text:'クーポン値引 -200'},{text:'ノート 680',marked:true},{text:'食材 498'},{text:'家庭用洗剤 1,250'},{text:'小計 4,208'},{text:'会計クーポン -100'},{text:'合計 4,108'}],{hasHighlight:true});
function ready(d){d.category='消耗品費';d.acknowledged=true;return d;}
test('mixed receipt: direct coupon is linked, shared coupon includes private goods',()=>{const d=fixture(),r=calculate(d);assert.equal(d.items.length,4);assert.equal(d.discounts[0].target,d.items[0].id);assert.equal(d.discounts[1].target,'all');assert.deepEqual(d.items.map(i=>i.selected),[true,true,false,false]);assert.deepEqual(r.rows.map(i=>i.sharedDiscount),[42,16,12,30]);assert.equal(r.total,4108);assert.equal(r.selected,2402);assert.equal(r.expense,2402);assert.equal(r.difference,0);});
test('business proportions apply after direct and shared discounts',()=>{const d=fixture();d.ratio=35;d.items[1].ratio=50;const r=calculate(d);assert.equal(r.expense,608+332);});
test('discount on a private item never reduces another selected item',()=>{const d=parseReceipt([{text:'工具 1000',marked:true},{text:'家庭用品 500'},{text:'値引 100'},{text:'合計 1400'}],{hasHighlight:true});assert.equal(calculate(d).expense,1000);assert.equal(calculate(d).difference,0);});
test('no marker selects all products; tax, subtotal and tender are not items',()=>{const d=parseReceipt(['文具店','2026/11/08','ボールペン ¥100','ノート ¥200','小計 300','合計 ¥300','内消費税 27','現金 500','お釣り 200','ポイント付与 3']);assert.equal(d.items.length,2);assert.equal(calculate(d).expense,300);});
test('receipt total stays unknown if only subtotal was found',()=>{assert.equal(parseReceipt(['ノート 100','小計 100']).declaredTotal,null);});
test('missing marker product match selects nothing',()=>{const d=parseReceipt([{text:'ノート 100'},{text:'合計 100',marked:true}],{hasHighlight:true});assert.equal(calculate(d).selectedCount,0);assert.ok(d.warnings.some(w=>w.includes('商品行')));});
test('fractional allocation conserves every yen and uses stable ordering',()=>{assert.deepEqual(apportion(1,[1,1,1]),[1,0,0]);assert.equal(apportion(201,[500,500,300]).reduce((a,b)=>a+b,0),201);});
test('ratio arithmetic uses exact basis points',()=>{assert.equal(roundRatio(101,50,'floor'),50);assert.equal(roundRatio(101,50,'round'),51);assert.equal(roundRatio(101,50,'ceil'),51);assert.equal(roundRatio(30000,33.33),9999);assert.ok(Number.isNaN(roundRatio(100,'')));assert.ok(Number.isNaN(roundRatio(100,101)));assert.equal(roundRatio(100,0),0);});
test('exclusive prices add external tax without double counting',()=>{const d=parseReceipt(['文具店','2026/11/08','税抜価格','ノート 1000','値引 -100','小計 900','10%外税 90','合計 990']);assert.equal(d.pricing,'exclusive');assert.equal(d.items.length,1);assert.equal(calculate(d).total,990);assert.equal(calculate(d).expense,990);});
test('mixed tax exclusive goods allocate the actual printed taxes',()=>{const d=ready(parseReceipt(['売店','2026/11/08','税抜価格','書籍 1000','飲料 100 *','小計 1100','10%外税 100','8%外税 8','合計 1208']));assert.equal(d.items.length,2);assert.equal(d.items[1].taxRate,8);assert.equal(calculate(d).total,1208);});
test('invalid and excessive discounts block registration',()=>{const d=ready(fixture());d.discounts[0].amount=5000;assert.ok(validateDraft(d,DEFAULT_SETTINGS).errors.some(x=>x.includes('超え')));d.discounts[0].amount='-1';assert.ok(validateDraft(d,DEFAULT_SETTINGS).errors.some(x=>x.includes('値引き額')));});
test('mismatch requires a reason, beyond general acknowledgement',()=>{const d=ready(fixture());d.declaredTotal=4200;assert.ok(validateDraft(d,DEFAULT_SETTINGS).errors.some(x=>x.includes('理由')));d.ackReason='送料92円は別の領収証で処理';assert.equal(validateDraft(d,DEFAULT_SETTINGS).errors.length,0);});
test('missing date and unclassified items block registration',()=>{const d=fixture();d.date='2026-02-30';assert.ok(validateDraft(d,DEFAULT_SETTINGS).errors.some(x=>x.includes('日付')));assert.ok(validateDraft(d,DEFAULT_SETTINGS).errors.some(x=>x.includes('科目')));});
test('CSV backup round trip recalculates totals and excludes image data',()=>{const r=recordFromDraft(ready(fixture()),DEFAULT_SETTINGS),backup={format:'keihi-local',version:1,records:[r]};const restored=readBackup(JSON.stringify(backup));assert.equal(restored[0].expense,2402);assert.equal(restored[0].items.length,4);assert.ok(!JSON.stringify(r).includes('rawText'));assert.ok(!JSON.stringify(r).includes('base64'));assert.equal(summarize(restored,'2026').categories['消耗品費'],2402);});
test('backup import rejects malformed records, version and NaN values',()=>{assert.throws(()=>readBackup('{"format":"keihi-local","version":9,"records":[]}'));const r=recordFromDraft(ready(fixture()),DEFAULT_SETTINGS);r.items[0].amount='Infinity';assert.throws(()=>readBackup(JSON.stringify({format:'keihi-local',version:1,records:[r]})));});
test('CSV guards formula injection and keeps Japanese Excel-compatible UTF-8 BOM',()=>{const r=recordFromDraft(ready(fixture()),DEFAULT_SETTINGS);r.merchant='=HYPERLINK("x")';const csv=toCSV([r]);assert.ok(csv.startsWith('\ufeff'));assert.ok(csv.includes('"\'=HYPERLINK'));assert.equal(csv.split('\r\n').length,3);});
test('same photo or same date/store/total produces a duplicate warning',()=>{const d=ready(fixture()),r=recordFromDraft(d,DEFAULT_SETTINGS);assert.equal(findDuplicates(d,[r]).length,1);d.editingId=r.id;assert.equal(findDuplicates(d,[r]).length,0);});
test('Reiwa and Japanese full-width date and yen normalize correctly',()=>{const d=parseReceipt(['お店','令和８年１１月８日','ノート　￥１，０００','合計 ￥１，０００']);assert.equal(d.date,'2026-11-08');assert.equal(calculate(d).expense,1000);});
test('bright marker colors match; paper and black print do not',()=>{for(const c of [[245,245,80],[125,245,140],[245,130,190],[120,200,245],[245,190,100]])assert.equal(isMarkerPixel(...c),true);assert.equal(isMarkerPixel(255,255,255),false);assert.equal(isMarkerPixel(30,30,30),false);assert.equal(isMarkerPixel(240,236,230),false);});
test('marker row overlap recognises a short name-only highlight',()=>{const width=100,height=20,data=new Uint8ClampedArray(width*height*4).fill(255);for(let y=5;y<15;y++)for(let x=2;x<35;x++){const p=(y*width+x)*4;data[p]=240;data[p+1]=245;data[p+2]=100;}assert.equal(markerCoverage({width,height,data},{x0:0,y0:4,x1:98,y1:16}).marked,true);assert.equal(markerCoverage({width,height,data},{x0:60,y0:4,x1:98,y1:16}).marked,false);});
test('Japanese long vowels survive normalization and unsigned coupon is a discount',()=>{const d=parseReceipt(['道具店','2026/11/08','ノート 1000','クーポン 100','合計 900']);assert.equal(d.items[0].name,'ノート');assert.equal(d.discounts.length,1);assert.equal(calculate(d).expense,900);});
test('product names containing 税 do not become tax total lines',()=>{const d=parseReceipt(['書店','2026/11/08','税務の本 1000','合計 1000']);assert.equal(d.items.length,1);});
test('editing an older record preserves its rounding rule',()=>{const d=ready(fixture());d.ratio=50;d.items[0].amount=1981;d.declaredTotal=4109;d.rounding='floor';const r=recordFromDraft(d,{...DEFAULT_SETTINGS,rounding:'ceil'});assert.equal(r.rounding,'floor');assert.equal(r.expense,calculate(d,{rounding:'floor'}).expense);});
test('sparse OCR totals reunite the label and amount by their row positions',()=>{const l=groupOCRRows([{text:'合計\n',bbox:{x0:40,y0:100,x1:80,y1:125}},{text:'4,108\n',bbox:{x0:400,y0:104,x1:470,y1:129}},{text:'内消費税',bbox:{x0:40,y0:150,x1:120,y1:175}}]);assert.equal(l.length,2);assert.equal(l[0].text,'合計 4,108');assert.equal(parseReceipt(['ノート 4108',l[0].text]).declaredTotal,4108);});
test('receipt total recovery accepts spaced and full-width total labels and digits',()=>{assert.equal(receiptTotalAmount('合 計 ￥４，１０８'),4108);assert.equal(receiptTotalAmount('お支払い金額 4,108円'),4108);assert.equal(receiptTotalAmount('TOTAL 4108'),4108);});
test('subtotals, coupons, quantities and bare amounts never become receipt totals',()=>{for(const t of ['小計 4108','商品合計 4208','合計クーポン -100','合計点数 4','合計数量 4','4,108','合計'])assert.equal(receiptTotalAmount(t),null,t);});
test('item counts after a printed total do not overwrite the monetary total',()=>{assert.equal(parseReceipt(['お店','ノート 100','合計 100','合計点数 1']).declaredTotal,100);});
test('uncertain total OCR requires a visible review warning',()=>{const d=parseReceipt(['お店','ノート 100',{text:'合計 100',confidence:60}]);assert.ok(d.warnings.some(w=>w.includes('支払総額の文字')));});

test('live scan automatically aggregates balanced clear receipts and preserves review state on restore',()=>{
 const d=fixture();assert.equal(canAutoScan(d,DEFAULT_SETTINGS,[],95),true);
 d.scanPending=true;d.acknowledged=true;d.paperRef='202611-001';
 const r=recordFromDraft(d,DEFAULT_SETTINGS);
 assert.equal(r.expense,2402);assert.equal(r.scanPending,true);
 assert.equal(summarize([r],2026).total,2402);
 const restored=readBackup(JSON.stringify({format:'keihi-local',version:1,records:[r]}))[0];
 assert.equal(restored.scanPending,true);assert.equal(restored.expense,2402);
 assert.equal(draftFromRecord(restored).acknowledged,false);
 assert.match(toCSV([r]),/スキャン仮登録・要確認/);
 assert.equal(canAutoScan(d,DEFAULT_SETTINGS,[r],95),false);
});
test('live scan requires review for ambiguous or unbalanced OCR',()=>{
 const d=fixture();assert.equal(canAutoScan(d,DEFAULT_SETTINGS,[],70),false);
 d.declaredTotal=4109;assert.equal(canAutoScan(d,DEFAULT_SETTINGS,[],95),false);
 d.declaredTotal=4108;d.warnings=['確認'];assert.equal(canAutoScan(d,DEFAULT_SETTINGS,[],95),false);
});

test('medical receipt uses patient payment not insurance points and keeps ledger separate',()=>{
 const r=parseMedicalReceipt(['みらい病院','2026年12月14日','診療点数 12500','総医療費 125000','患者負担額 37500','今回お支払額 25000']);
 assert.equal(r.amount,25000);assert.equal(r.provider,'みらい病院');assert.equal(validateMedical(r),true);
 r.patient='本人';r.compensation=30000;
 const other={...r,id:'other',amount:6000,compensation:0};
 assert.deepEqual(summarizeMedical([r,other],2026),{count:2,paid:31000,compensation:25000,net:6000,pending:2});
 assert.equal(readMedicalBackup(JSON.stringify({medical:[r]}))[0].amount,25000);assert.match(medicalCSV([r]),/本人/);
});
test('medical receipt without actual patient payment is not auto registered',()=>{
 const r=parseMedicalReceipt(['みらい病院','2026年12月14日','診療点数 12000','総医療費 120000']);
 assert.equal(r.amount,null);assert.equal(validateMedical(r),false);
});

test('ordinary medical deduction uses the income threshold and 2 million yen cap',()=>{
 assert.equal(medicalDeduction(150000,3000000),50000);
 assert.equal(medicalDeduction(150000,1000000),100000);
 assert.equal(medicalDeduction(10000,3000000),0);
 assert.equal(medicalDeduction(3000000,3000000),2000000);
 assert.equal(medicalDeduction(10000,-1),null);
});
test('actual medical payment takes precedence over subsequent patient liability and billing',()=>{
 const r=parseMedicalReceipt(['みらい病院','2026年12月14日','今回お支払額 25000','患者負担額 37500','今回請求額 40000']);
 assert.equal(r.amount,25000);
 assert.equal(parseMedicalReceipt(['みらい病院','2026年12月14日','今回請求額 40000']).confidence,0);
});

test('continuous scanning merges ordered overlaps without double counting coupons or losing repeated purchases',()=>{
 const rows=(...a)=>a.map(text=>({text,marked:text.includes('工具'),confidence:95}));
 const a=rows('みらい商店','2026年12月14日','工具 1000','工具 1000','値引 -100','用紙 500');
 const b=rows('値引 -100','用紙 500','工具 1000','小計 3400','合計 3400');
 const m=mergeScanLines(a,b);assert.equal(m.ok,true);assert.equal(m.added,3);
 assert.equal(m.lines.filter(x=>x.text==='工具 1000').length,3);
 const d=parseReceipt(m.lines,{hasHighlight:false});assert.equal(calculate(d).expense,3400);
 assert.equal(mergeScanLines(m.lines,b).added,0);
 assert.equal(mergeScanLines(m.lines,a).added,0);
 assert.equal(mergeScanLines(a,rows('別商品 100','合計 100')).ok,false);
});
test('continuous scanning does not accept a single repeated line as sufficient overlap',()=>{
 const a=[{text:'工具 1000'},{text:'工具 1000'}],b=[{text:'工具 1000'},{text:'工具 1000'},{text:'合計 3000'}];
 assert.equal(mergeScanLines(a,b).ok,false);
});

test('isolated colored glyph edges and a single video color streak are not a highlighter',()=>{
 const width=100,height=30,data=new Uint8ClampedArray(width*height*4).fill(255);
 for(let y=5;y<25;y++)for(let x=0;x<width;x+=4){const p=(y*width+x)*4;data[p]=120;data[p+1]=200;data[p+2]=245;}
 for(let x=5;x<80;x++){const p=(12*width+x)*4;data[p]=120;data[p+1]=200;data[p+2]=245;}
 assert.equal(markerCoverage({width,height,data},{x0:0,y0:5,x1:99,y1:25}).marked,false);
});
