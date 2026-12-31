'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create,chatId}=require('../chatgpt.cjs');
const {call}=require('../chatgpt-page.cjs');
const ID='4f6a79a0-2255-4d6a-b62a-8c87c5b4252b',URL_=`https://chatgpt.com/c/${ID}`;

// A made-up ChatGPT tab: it answers the page functions by name and plays the page's side of a chat.
function world({limits={},url='https://chatgpt.com/',signedIn=true,answers=[],script={},open=[]}={}){
 const log=[],reports=[],tabs=[];let clicks=0;
 const page={box:'',busy:false,answers:[...answers],questions:answers.length,length:answers.length?5:0,complete:answers.length?true:undefined,level:'6.2 Extra High',trouble:'',robot:false,signedIn,files:[],...script.page};
 const functions={
  look:()=>{script.look?.(page,log);return {path:new URL(tabs.at(-1).url).pathname,ready:true,login:!page.signedIn,robot:page.robot,box:true,draft:page.box.trim(),old:Boolean(page.old),lost:false,title:page.title||'',attached:page.files.length,send:Boolean(page.box)&&!page.stuck,busy:page.busy,uploading:false,questions:page.questions,answers:page.answers,question:page.asked??'q',answer:page.reply??page.answers.at(-1)??'',length:page.length,complete:page.complete,level:page.level,starting:Boolean(page.starting),known:page.known!==false,trouble:page.trouble}},
  mark:()=>{page.old=true},focus:()=>true,holds:text=>page.box.replace(/\s/g,'')===text.replace(/\s/g,''),clear:text=>{log.push('clear');page.files=[];if(page.box===text)page.box=''},
  press:text=>{if(page.box!==text)return false;log.push('press');clicks++;if(script.press)return script.press(page,tabs);page.sent=page.box;page.box='';page.sentFiles=page.files;page.files=[];page.questions++;page.busy=true;page.reply='';tabs.at(-1).url=URL_;let n=0;script.look=script.look||(()=>{if(++n===2){page.answers.push('new');page.reply='new';page.length=3;page.complete=false}if(n===4){page.length=9;page.complete=true;page.busy=false}});return true},
  keep:()=>{log.push('keep')},show:newest=>{log.push(newest?'to the newest answer':'back to the place');return true},
  take:()=>({text:`Answer to ${page.sent||'the last question'}`,id:page.answers.at(-1),question:'q'}),
 };
 const tab=address=>{const t={url:address,title:'ChatGPT',close:async()=>{log.push('close tab');tabs.splice(tabs.indexOf(t),1)},startCDPSession:async()=>{
  const receive=[],end=[];log.push('attach '+new URL(t.url).host);
  const reply=(id,result)=>receive.forEach(f=>f({id,result}));
  return {onDidReceiveMessage:f=>{receive.push(f);return {dispose(){}}},onDidClose:f=>{end.push(f);return {dispose(){}}},close:async()=>{},async sendMessage({id,method,params}){
   if(method==='Target.getTargets')return reply(id,{targetInfos:[{type:'page',targetId:'t'}]});
   if(method==='Target.attachToTarget')return reply(id,{sessionId:'s'});
   if(method==='Input.insertText'){page.box+=script.typed?script.typed(params.text):params.text;return reply(id,{})}
   if(method==='Page.navigate'){log.push('load '+params.url);page.files=[];t.url=params.url;return reply(id,{})}
   if(method==='Page.reload'){log.push('reload');setTimeout(()=>{page.old=false;script.reloaded?.(page)},5);return reply(id,{})}
   if(method==='DOM.getDocument')return reply(id,{root:{nodeId:1}});
   if(method==='DOM.querySelectorAll')return reply(id,{nodeIds:[2,3]});
   if(method==='DOM.getAttributes')return reply(id,{attributes:params.nodeId===2?['type','file','accept','image/*']:['type','file']});
   if(method==='DOM.setFileInputFiles'){page.field=params.nodeId;page.files=[...params.files];return reply(id,{})}
   if(method!=='Runtime.evaluate')return reply(id,{});
   assert.equal(new URL(t.url).host,'chatgpt.com','no other site is ever read');
   const [,name,args]=/\)\(\)\["(\w+)"\]\(\.\.\.(\[[\s\S]*\])\):\{away:true\}$/.exec(params.expression);return reply(id,{result:{value:functions[name](...JSON.parse(args))}});
  }}}};tabs.push(t);return t};
 open.forEach(tab);
 const vscode={workspace:{isTrusted:true},window:{get browserTabs(){return tabs},activeBrowserTab:undefined,openBrowserTab:async(address,options)=>{log.push((options.background?'open behind ':'open in front ')+address);return tab(address)},showInformationMessage:async text=>{log.push('tell: '+text)}}};
 const request=async(path,body)=>{if(body)reports.push(body);return script.report?await script.report(body,page,tabs):{ok:true}};
 const worker=create({vscode,request,pause:()=>new Promise(setImmediate),limits:{page:400,login:400,typed:200,calm:0,upload:200,sent:200,answer:3000,...limits}});
 return {worker,page,log,reports,tabs,get clicks(){return clicks},ask:async job=>{await worker.run({id:'j',kind:'ask',message:'What if funding is 0?',files:[],url:'',...job});return reports.at(-1)}};
}

test('a question is typed behind, sent once, and the finished answer is handed back',async()=>{
 const w=world(),end=await w.ask();
 assert.deepEqual([end.done,end.answer,end.answer_id,end.level,end.url,end.sent],[true,'Answer to What if funding is 0?','new','6.2 Extra High',URL_,true]);
 assert.equal(w.clicks,1);assert.equal(w.log[0],'open behind https://chatgpt.com/');
 const stages=[...new Set(w.reports.map(r=>r.stage))];assert.deepEqual(stages,['opening','sending','thinking','writing']);
 assert.ok(w.reports.findIndex(r=>r.stage==='sending')<w.reports.findIndex(r=>r.sent),'the service knows of the sending before it happens');
});
test('a half-written answer is never taken',async()=>{
 let looks=0;const w=world({script:{press:page=>{page.box='';page.questions++;page.busy=true;page.reply='';return true}}});
 const real=w.page;Object.defineProperty(real,'length',{get(){looks++;return looks<40?looks:40},set(){}});
 Object.assign(real,{answers:[]});setTimeout(()=>{real.answers.push('new');real.reply='new';real.complete=false;real.busy=false;setTimeout(()=>{real.complete=true},60)},20);
 const end=await w.ask();assert.equal(end.done,true);assert.ok(looks>=42,'waited until the text stood still: '+looks);
});
test('the project chat is opened again and used where it already is open',async()=>{
 const again=world({url:URL_,answers:['old']});assert.equal((await again.ask({url:URL_})).done,true);assert.equal(again.log[0],'open behind '+URL_);
 const there=world({answers:['old'],open:['https://chatgpt.com/c/aaaaaaaa-0000',URL_]});assert.equal((await there.ask({url:URL_})).done,true);assert.equal(there.log.some(x=>x.startsWith('open')),false);
 const early=world({answers:[],open:[URL_],script:{page:{questions:1,busy:true}}});let n=0;early.page.busy=false;assert.equal((await early.ask({url:URL_})).done,true,'a chat without an answer yet is there');
 const lost=world({answers:[]});const end=await lost.ask({url:URL_});assert.match(end.error,/did not open.*new_chat/);assert.equal(lost.clicks,0);
});
test('two questions at the same moment get a tab each',async()=>{
 const tabs=[],seen=[];let ready;const opened=new Promise(done=>{ready=done});
 const vscode={workspace:{isTrusted:true},window:{get browserTabs(){return tabs},openBrowserTab:async url=>{const t={url,startCDPSession:async()=>{seen.push(t);throw Error('enough')},close(){}};tabs.push(t);await opened;return t}}};
 const worker=create({vscode,request:async()=>({ok:true}),pause:()=>new Promise(setImmediate)}),job=id=>worker.run({id,kind:'ask',message:'x',files:[],url:''}),both=[job('a'),job('b')];
 await new Promise(setImmediate);ready();await Promise.all(both);assert.deepEqual([tabs.length,new Set(seen).size],[2,2]);
});
test('login waits in front, is never read, and then goes on by itself',async()=>{
 let n=0;const w=world({signedIn:false});
 const step=()=>{n++;if(n===10){w.tabs.at(-1).url='https://accounts.google.com/signin'}if(n===40){w.tabs.at(-1).url='https://chatgpt.com/';w.page.signedIn=true}if(!w.reports.at(-1)?.done&&n<400)setImmediate(step)};setImmediate(step);
 const end=await w.ask();assert.equal(end.done,true);
 assert.ok(w.log.includes('open in front https://chatgpt.com/')&&w.log.includes('close tab')&&w.log.some(x=>x.startsWith('tell: Log in')));
 assert.equal(w.log.some(x=>x.startsWith('attach')&&!x.endsWith('chatgpt.com')),false);assert.ok(w.reports.some(r=>r.stage==='login'));
 const never=world({signedIn:false});assert.match((await never.ask()).error,/Nobody logged in.*Nothing was sent/);
});
test('a check for robots is left to the user',async()=>{
 const w=world({script:{page:{robot:true}}}),end=await w.ask();assert.match(end.error,/confirm that you are a person.*Nothing was sent/);assert.equal(w.clicks,0);assert.ok(w.log.some(x=>x.startsWith('open in front')));
});
test('unfinished text of the user stays, and our own is removed when it cannot be sent',async()=>{
 const own=world({script:{page:{box:'my own half sentence'}}});assert.match((await own.ask()).error,/something unfinished.*Nothing was sent/);assert.equal(own.page.box,'my own half sentence');
 const other=world({script:{typed:()=>'something else'}});assert.match((await other.ask()).error,/did not arrive.*Nothing was sent/);assert.deepEqual([other.page.box,other.clicks],['something else',0],'what is not ours stays');
 const stuck=world({script:{page:{stuck:true}}});assert.match((await stuck.ask()).error,/Send button did not become ready.*Nothing was sent/);assert.deepEqual([stuck.page.box,stuck.clicks],['',0]);
});
test('a question that was stopped, forgotten or cannot be announced is not sent',async()=>{
 for(const report of [body=>({ok:true,cancelled:body.stage==='sending'}),body=>({ok:true,gone:body.stage==='sending'}),body=>{if(body.stage==='sending')throw Error('ECONNREFUSED');return {ok:true}}]){
  const w=world({script:{report}}),end=await w.ask();assert.match(end.error,/Nothing was sent/);assert.deepEqual([w.clicks,w.page.box],[0,'']);
 }
});
test('the question goes to the chat of the project and to no other',async()=>{
 const other='https://chatgpt.com/c/bbbbbbbb-1111';let looks=0;
 const busy=world({answers:['old'],open:[URL_],script:{page:{busy:true},look:page=>{if(++looks===4){busy.tabs.at(-1).url=other;page.busy=false}}}}),end=await busy.ask({url:URL_});
 assert.match(end.error,/moved to another chat.*Nothing was sent/);assert.deepEqual([busy.clicks,busy.page.box],[0,'']);
 const late=world({answers:['old'],open:[URL_],script:{report:(body,page,tabs)=>{if(body.stage==='sending')tabs.at(-1).url=other;return {ok:true}}}});assert.match((await late.ask({url:URL_})).error,/moved to another chat.*Nothing was sent/);assert.equal(late.clicks,0);
});
test('what the user adds to the box before Send is not sent and not deleted',async()=>{
 const w=world({script:{report:(body,page)=>{if(body.stage==='sending'&&!body.error)page.box+=' and my note';return {ok:true}}}}),end=await w.ask();assert.match(end.error,/changed before it was sent.*Nothing was sent/);assert.deepEqual([w.clicks,w.page.box],[0,'What if funding is 0? and my note']);
});
test('after Send, no failure claims that nothing was sent',async()=>{
 const closing=world({script:{press:(page,tabs)=>{page.box='';tabs.length=0;return true}}});assert.match((await closing.ask()).error,/closed.*may have been sent/);
 const closed=world({script:{report:(body,page,tabs)=>{if(body.sent)tabs.length=0;return {ok:true}}}});assert.match((await closed.ask()).error,/The question was sent.*do not send it again/);
 const moved=world({script:{report:(body,page,tabs)=>{if(body.stage==='writing')tabs.at(-1).url='https://chatgpt.com/';return {ok:true}}}});assert.match((await moved.ask()).error,/The question was sent/);
 const trouble=world({script:{press:page=>{page.box='';page.questions++;page.reply='';page.trouble='Something went wrong';return true}}});assert.match((await trouble.ask()).error,/ChatGPT says: “Something went wrong”.*Do not send it again/);
});
test('nothing is typed until the account and the level of the user are there',async()=>{
 let start=0;const w=world({limits:{calm:20},script:{page:{level:'6.2 Instant',starting:true,known:false},look:page=>{
  const t=Date.now()-(start=start||Date.now());if(t>15)page.starting=false;if(t>60)page.level='6.2 Extra High';if(t>90)page.known=true;
  if(page.box&&t<90)assert.fail('typed too early');
  if(w.clicks&&!page.reply){page.answers.push('new');page.reply='new';page.length=9;page.complete=true;page.busy=false}
 }}});
 const end=await w.ask();assert.deepEqual([end.done,end.level],[true,'6.2 Extra High']);
 const own=world({limits:{calm:20},script:{page:{level:'6.2 Instant'}}}),t=Date.now();assert.equal((await own.ask()).done,true);assert.ok(Date.now()-t>=100,'Instant is believed later');
});
test('Send pressed by the user while a file loads counts as sent, once',async()=>{
 let n=0;const w=world({script:{page:{stuck:true},look:page=>{
  if(page.box&&++n===4){page.box='';page.files=[];page.questions++;page.busy=true;page.reply='';w.tabs.at(-1).url=URL_}
  if(n&&!page.box&&++n===8){page.answers.push('new');page.reply='new';page.length=9;page.complete=true;page.busy=false}
 }}}),end=await w.ask({files:['/work/a.pdf']});
 assert.deepEqual([end.done,end.sent,w.clicks],[true,true,0]);
});
test('files go to the field that takes any file',async()=>{
 const w=world(),end=await w.ask({files:['/work/a.pdf']});assert.equal(end.done,true);assert.deepEqual([w.page.field,w.page.sentFiles],[3,['/work/a.pdf']]);
 const failed=world({script:{page:{stuck:true}}}),no=await failed.ask({files:['/work/a.pdf']});assert.match(no.error,/already been handed to ChatGPT/);assert.deepEqual([failed.page.files,failed.clicks,failed.log.at(-1)],[[],0,'load https://chatgpt.com/']);
 const there=world({script:{page:{files:['old.pdf']}}});assert.match((await there.ask()).error,/something unfinished/);assert.deepEqual(there.page.files,['old.pdf']);
});
test('a tab that was open all along is loaded again before it is used',async()=>{
 const w=world({answers:['old'],open:[URL_],script:{reloaded:page=>{page.answers=['old','from the phone'];page.questions=2}}}),end=await w.ask({url:URL_});
 assert.deepEqual([end.done,w.log.indexOf('reload')<w.log.indexOf('press'),w.log.filter(x=>x==='reload').length,w.page.answers],[true,true,1,['old','from the phone','new']]);
 const draft=world({answers:['old'],open:[URL_],script:{page:{box:'mine'}}});await draft.ask({url:URL_});assert.deepEqual([draft.log.includes('reload'),draft.page.box],[false,'mine']);
 const fresh=world({answers:['old']});await fresh.ask({url:URL_});assert.equal(fresh.log.includes('reload'),false);
});
test('a chat the user already has is opened and named, and nothing is typed',async()=>{
 const deep='https://chatgpt.com/g/g-p-abc-perps/c/'+ID,w=world({answers:['old'],script:{page:{title:'Perps brainstorm'}}}),end=await w.ask({kind:'use',message:'',url:deep});
 assert.deepEqual([end.done,end.title,end.question,end.url,w.clicks,w.page.box,w.log[0]],[true,'Perps brainstorm','q',deep,0,'','open behind '+deep]);
 const lost=world();assert.match((await lost.ask({kind:'use',message:'',url:deep})).error,/did not open.*Nothing was changed/);
});
test('read hands back the last answer without typing',async()=>{
 const w=world({answers:['old'],open:[URL_]}),end=await w.ask({kind:'read',message:'',url:URL_});assert.deepEqual([end.done,end.answer_id,end.question,w.clicks,w.page.box],[true,'old','q',0,'']);
});
test('the page library is one self-contained script and chat addresses are recognised',()=>{
 assert.doesNotThrow(()=>new Function('return '+call('look')));assert.ok(call('holds','a"b\u2028</script>').includes(JSON.stringify('a"b\u2028</script>')));
 assert.deepEqual([URL_,URL_+'?x=1','https://chatgpt.com/g/g-abc/c/'+ID,'https://chatgpt.com/','https://chatgpt.com/c/WEB:123456789','https://evil.com/c/'+ID,undefined].map(chatId),[ID,ID,ID,'','','','']);
});
test('a Library chat can have its page opened, and keep its place in it',async()=>{
 const w=world({answers:['old']});await w.worker.show(URL_);assert.deepEqual(w.log,['open behind '+URL_]);
 assert.equal(await w.worker.place(URL_,'keep'),false);await w.worker.place(URL_,'back');assert.equal(await w.worker.place(URL_,'newest'),true);
 assert.deepEqual(w.log.filter(x=>!x.startsWith('attach')).slice(1),['keep','back to the place','to the newest answer']);
 assert.equal(await w.worker.place('https://chatgpt.com/c/not-open-00','keep'),false);await assert.rejects(()=>w.worker.show('https://evil.com/c/'+ID),/not a ChatGPT chat/);
 // Open, and still asked for: it failed to load.
 await w.worker.show(URL_);assert.equal(w.log.at(-1),'reload');assert.equal(w.tabs.length,1);
});
test('a chat that leads to the sign-in says so and leaves no tabs behind',async()=>{
 const w=world();const first=w.worker.show(URL_);await new Promise(setImmediate);w.tabs[0].url='https://chatgpt.com/';await assert.rejects(first,/need to log in/);
 const again=w.worker.show(URL_);await new Promise(setImmediate);await new Promise(setImmediate);w.tabs.at(-1).url='https://chatgpt.com/';await assert.rejects(again,/need to log in/);assert.equal(w.tabs.length,1);
 // A tab the user moved to another chat is the user's.
 w.tabs[0].url='https://chatgpt.com/c/cccccccc-1111';const third=w.worker.show(URL_);await third;assert.equal(w.tabs.length,2);
});
