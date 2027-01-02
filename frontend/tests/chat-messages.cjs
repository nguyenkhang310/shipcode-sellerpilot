const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');
const {languages}=require('./i18n-fixture.cjs');
const filename=path.resolve(__dirname,'../src/features/assistant/chatMessages.ts');
const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const loaded={exports:{}};
const timeline={};
const timelineCode=ts.transpileModule(fs.readFileSync(path.join(path.dirname(filename),'live/timeline.ts'),'utf8'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext('(function(exports){'+timelineCode+'\n})',{})(timeline);
vm.runInNewContext('(function(require,module,exports){'+code+'\n})',{})(name=>name==='./live/timeline'
  ? timeline : name==='../../i18n/languages' ? languages : {productDraftImageUrl:url=>'http://api'+url},loaded,loaded.exports);
const {restoreMessages,latestProductCards}=loaded.exports;
const {assistantText,assistantMessage,assistantContent,chatTimeline}=loaded.exports;

test('saving a voice turn keeps the keys used by the two streaming bubbles',()=>{
 const data={run_id:81,answer:'Shop có hai đơn.',facts:{live_turn_id:'voice-turn'}};
 const rows=restoreMessages([{message:'Hôm nay có bao nhiêu đơn?',response:data}]);
 assert.equal(rows[0].id,timeline.liveMessageKey('voice-turn','user'));
 assert.equal(rows[1].id,timeline.liveMessageKey('voice-turn','assistant'));
});

test('report snapshot survives answer normalization and history restoration',()=>{
 const report={title:'Hiệu quả kinh doanh',metrics:[{label:'Giá trị đơn',value:0,unit:'vnd'}],charts:[],table:null};
 const response={run_id:80,tool:'get_shop_summary',answer:JSON.stringify({answer:'Chưa có đơn.'}),report};
 const fresh=assistantMessage(response);
 assert.equal(fresh.response.report,report);
 const history=restoreMessages([{message:'Doanh thu hôm nay',response}]);
 assert.equal(history[1].response.report,report);
 assert.equal(history[1].response.report.metrics[0].value,0);
});

const salesReport=(subtitle,value)=>({
 title:'Hiệu quả kinh doanh',subtitle,as_of:'2026-11-21T05:00:00Z',
 metrics:[{label:'Giá trị đơn hàng',unit:'vnd',value},{label:'Đơn hợp lệ',unit:'count',value:3244}],
 charts:[{kind:'line',title:'Diễn biến giá trị đơn hàng',unit:'vnd',points:[]}],table:null,
});

test('a verified Live sales result keeps one answer and one report while audio captions stream',()=>{
 const answer='Hôm nay, tổng giá trị đơn là **440.000đ**.';
 const report=salesReport('2026-11-21',440000);
 const result={report,sales_context:{sales_metric:'order_value'},answer,spoken_summary:answer.replaceAll('**','')};
 const content=assistantContent({text:'Bốn trăm bốn mươi nghìn đồng.',liveResults:[result]});
 assert.equal(content.text,answer);
 assert.equal(content.reports.length,1);
 assert.equal(content.details.length,0);
});

test('Live writes only the words already heard, then keeps them when every figure was said',()=>{
 const answer='Today, your shop had 12 valid orders worth 8,570,000 dong.';
 const result={id:'r',report:salesReport('2026-12-29',8570000),sales_context:{},language:'en',answer,spoken_summary:answer};
 const at=text=>assistantContent({text,livePending:true,liveResults:[result]});
 assert.equal(at('').text,'');
 assert.equal(at('').expected,answer);
 assert.equal(at('').reports.length,1);
 assert.equal(at('Today, you received 12').text,'Today, you received 12');
 const saved=text=>assistantContent({text,response:{facts:{live_results:[result]}}});
 const spoken='Today, you received 12 orders with a total value of 8,570,000 Vietnamese dong.';
 assert.equal(saved(spoken).text,spoken);
 assert.equal(saved(spoken).expected,'');
 assert.equal(saved('Today, you received 12 orders worth 8,750,000 dong.').text,answer);
 assert.equal(saved('').text,answer);
 const week='From 23 Dec to 29 Dec 2026, your shop had 151 valid orders.';
 const weekly={...result,answer:week,spoken_summary:week};
 assert.equal(assistantContent({text:'This week you had 151 orders.',response:{facts:{live_results:[weekly]}}}).text,'This week you had 151 orders.');
});

test('a voice report attaches to one answer before transcription and keeps its identity when saved',()=>{
 const report=salesReport('2026-11-15 → 2026-11-21',19826570000);
 const first={id:'first',turn_id:'sales',report,sales_context:{},language:'vi',answer:'Có 3.244 đơn, tổng 19.826.570.000đ.'};
 const second={...first,id:'retry',report:{...report,as_of:'2026-11-21T05:01:00Z'}};
 const question={turnId:'sales',role:'user',text:'Tuần qua bán được bao nhiêu?'};
 const caption={turnId:'sales',role:'assistant',text:'Shop có ba nghìn hai trăm bốn mươi bốn đơn.'};
 const early=chatTimeline([],[question],[first]);
 const inProgress=chatTimeline([],[question,caption],[first,second]);
 const content=assistantContent(inProgress[1]);
 assert.equal(inProgress.length,2);
 assert.equal(early[1].id,inProgress[1].id);
 assert.equal(content.reports.length,1);
 assert.equal(content.reports[0].report,second.report);
 assert.equal(content.originalText,caption.text);
 assert.doesNotMatch(content.text,/ba nghìn|3\.244|19\.826/);
 const response={run_id:302,answer:caption.text,report,facts:{live_turn_id:'sales',live_results:[first,second]}};
 const stored=restoreMessages([{message:question.text,response}]);
 const visible=chatTimeline(stored,[question,caption],[first,{...second,id:'late'}]);
 assert.equal(visible.length,2);
 assert.equal(visible[1].id,inProgress[1].id);
 assert.equal(assistantContent(visible[1]).reports[0].key,content.reports[0].key);
 assert.equal(assistantContent(visible[1]).reports.length,1);
});

test('reports preserve distinct periods and text containing comparison, a specific metric, or actionable guidance',()=>{
 const report=salesReport('Hôm nay',19826570000);
 const message={id:'summary',role:'assistant',text:'Hôm qua cùng giờ có 5 đơn. Hôm nay có 3 đơn.',
  response:{tool:'get_shop_summary',provider:'deterministic_parser',facts:{compare_yesterday:true},report}};
 assert.equal(assistantContent(message).text,message.text);
 message.response.facts={sales_metric:'units'};
 assert.equal(assistantContent(message).text,message.text);
 const precise={...message,response:{...message.response,facts:{seller_preferences:{response_style:'giải thích chi tiết'}}}};
 assert.equal(assistantContent(precise).text,message.text);
 const details='Kiểm tra giá vốn trước khi tăng ngân sách.';
 const voice={...message,response:undefined,liveResults:[
   {report,answer:details,spoken_summary:'Kiểm tra giá vốn.'},
   {report:salesReport('Hôm qua',500000),answer:'Xem lại hôm qua.'},
 ]};
 const result=assistantContent(voice);
 assert.equal(result.reports.length,2);
 assert.equal(result.text,message.text);
 assert.deepEqual(Array.from(result.details),[details]);
});
const draft={id:1,status:'ready',preview_urls:['/image-a','/image-b']};
const turn=(id,tool,message,answer,product=draft)=>({message,response:{run_id:id,tool,answer,product_draft:product}});

test('history combines internal image upload with the seller caption and keeps its gallery',()=>{
 const messages=restoreMessages([
  turn(1,'create_product_draft','Đã thêm 2 ảnh sản phẩm','Sản phẩm tên gì?'),
  turn(2,'prepare_product_publish','Bàn phím trắng, bán 990k, kho 20','Bản nháp đã đủ thông tin.'),
  turn(3,'update_product_draft','Để 850k nhé','Đã sửa giá.'),
 ]);
 assert.equal(messages.length,4);
 assert.equal(messages[0].text,'Bàn phím trắng, bán 990k, kho 20');
 assert.equal(JSON.stringify(messages[0].imageUris),JSON.stringify(['http://api/image-a','http://api/image-b']));
 assert.equal(messages[2].imageUris,undefined);
 assert.equal(messages.some(message=>message.text==='Sản phẩm tên gì?'),false);
});

test('upload without a following seller turn remains recoverable',()=>{
 const messages=restoreMessages([turn(1,'create_product_draft','Đã thêm ảnh','Bạn đang bán gì?')]);
 assert.equal(messages.length,2);
 assert.equal(messages[0].imageUris.length,2);
});

test('cancelled draft history does not reload deleted images; ordinary chat stays intact',()=>{
 const messages=restoreMessages([
  turn(1,'create_product_draft','Đã thêm ảnh','Bạn đang bán gì?',{...draft,status:'cancelled'}),
  turn(2,'update_product_draft','Hủy','Đã hủy',{...draft,status:'cancelled'}),
  turn(3,'get_inventory','Xem kho','Còn 20 cái',null),
 ]);
 assert.equal(messages.length,4);
 assert.equal(messages[0].imageUris,undefined);
 assert.equal(messages[3].text,'Còn 20 cái');
});

test('each product keeps its own latest card when multiple products share a conversation',()=>{
 const messages=restoreMessages([
  turn(1,'prepare_product_publish','Sản phẩm một','Bản nháp một'),
  turn(2,'update_product_draft','Đổi giá một','Đã sửa một'),
  turn(3,'prepare_product_publish','Sản phẩm hai','Bản nháp hai',{...draft,id:2}),
 ]);
 const cards=latestProductCards(messages);
 assert.equal(cards.size,2);
 assert(cards.has('2:a')&&cards.has('3:a'));
 assert(!cards.has('1:a'));
});

test('serialized answer is decoded for fresh messages and persisted history, without changing seller text',()=>{
 const answer='Hôm nay chưa có đơn mới.\n\nGiá trị đơn là 0đ.';
 const wrapped=JSON.stringify({answer});
 const input=turn(20,'get_shop_summary',wrapped,wrapped,null);
 const fresh=assistantMessage(input.response);
 assert.equal(fresh.text,answer);
 assert.equal(fresh.response.answer,answer);
 assert.equal(input.response.answer,wrapped);
 const messages=restoreMessages([input]);
 assert.equal(messages[0].text,wrapped);
 assert.equal(messages[1].text,answer);
});

test('nested and fenced answer objects are decoded but code samples and literal escapes are preserved',()=>{
 assert.equal(assistantText(JSON.stringify({answer:JSON.stringify({answer:'Nội dung.'})})),'Nội dung.');
 assert.equal(assistantText('```json\n{"answer":"Dòng một.\\nDòng hai."}\n```'),'Dòng một.\nDòng hai.');
 for (const text of ['Văn bản có \\n giữ nguyên.','{"answer":"Ví dụ", "stock":8}',
   'Ví dụ: {"answer":"Nội dung"}', '```ts\nconst answer = "Ví dụ";\n```']) {
   assert.equal(assistantText(text),text);
 }
});

test('a text-first draft does not consume its later gallery when history is restored',()=>{
 const messages=restoreMessages([
  turn(1,'update_product_draft','Đăng bàn phím giúp mình','Bạn thêm ảnh nhé.',{id:1,status:'collecting',preview_urls:[]}),
  turn(2,'create_product_draft','Đã thêm 2 ảnh','Đã nhận ảnh.'),
  turn(3,'prepare_product_publish','Đúng mẫu này','Bản nháp sẵn sàng.'),
 ]);
 assert.equal(messages[0].imageUris?.length||0,0);
 assert.deepEqual(Array.from(messages[2].imageUris),['http://api/image-a','http://api/image-b']);
});

test('appended photos stay with their own caption and an unfinished last upload is visible',()=>{
 const product={...draft,preview_urls:['/front','/side','/back']};
 const upload=(id,start,count)=>({...turn(id,'create_product_draft','Ảnh '+id,'Đã nhận ảnh.',product),
   response:{...turn(id,'create_product_draft','','',product).response,facts:{image_start_index:start,new_image_count:count}}});
 const messages=restoreMessages([
   turn(1,'update_product_draft','Đăng bàn phím','Bạn thêm ảnh nhé.',product),
   upload(2,0,1),turn(3,'update_product_draft','Mặt trước đây','Đã nhận.',product),
   upload(4,1,1),turn(5,'update_product_draft','Thêm mặt bên','Đã nhận.',product),
   upload(6,2,1),
 ]);
 assert.equal(messages.length,8);
 assert.equal(messages[0].imageUris,undefined);
 assert.deepEqual(Array.from(messages[2].imageUris),['http://api/front']);
 assert.deepEqual(Array.from(messages[4].imageUris),['http://api/side']);
 assert.deepEqual(Array.from(messages[6].imageUris),['http://api/back']);
 assert.equal(messages[6].text,'Ảnh 6');
});

test('a repeated photo resolves to its existing gallery position without showing unrelated photos',()=>{
 const data={...turn(1,'create_product_draft','','').response,
   product_draft:{...draft,preview_urls:['/front','/side','/back']},
   facts:{image_start_index:3,new_image_count:0,image_indices:[1]}};
 assert.deepEqual(Array.from(loaded.exports.uploadedImageUris(data)),['http://api/side']);
 assert.equal(loaded.exports.uploadedImageUris({...data,facts:{image_start_index:3,new_image_count:0}}),undefined);
});
