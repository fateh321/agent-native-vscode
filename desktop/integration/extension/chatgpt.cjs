"use strict";
// The hands for ChatGPT: takes questions that agents left in the Library service (app/chatgpt.py), types them into the
// user's own ChatGPT in Library's browser tab, waits for the answer and hands it back word for word.
const {randomUUID}=require('node:crypto');
const {call}=require('./chatgpt-page.cjs');
const HOME='https://chatgpt.com/';
const sleep=ms=>new Promise(done=>setTimeout(done,ms));
const chatId=url=>/^https:\/\/chatgpt\.com\/(?:g\/[\w%-]+\/)?c\/([\w-]{8,100})(?=$|[/?#])/.exec(url||'')?.[1]||'';
const onChatGPT=url=>/^https:\/\/chatgpt\.com(?:\/|$)/.test(url||'');
class Problem extends Error{}

/** Control of one browser tab. */
async function control(tab){
 const session=await tab.startCDPSession(),waiting=new Map();let next=0,closed=false;
 const end=()=>{closed=true;for(const {reject} of waiting.values())reject(Error('closed'));waiting.clear()};
 const heard=session.onDidReceiveMessage(message=>{const w=waiting.get(message?.id);if(!w)return;waiting.delete(message.id);if(message.error)w.reject(Error(message.error.message||'refused'));else w.resolve(message.result)});
 const over=session.onDidClose(end);
 const send=(method,params={},sessionId,limit=20000)=>new Promise((resolve,reject)=>{
  if(closed){reject(Error('closed'));return}
  const id=++next,timer=setTimeout(()=>{if(waiting.delete(id))reject(Error('no answer from the page'))},limit),done=f=>value=>{clearTimeout(timer);f(value)};
  waiting.set(id,{resolve:done(resolve),reject:done(reject)});
  Promise.resolve(session.sendMessage({id,method,params,...(sessionId?{sessionId}:{})})).catch(error=>{if(waiting.delete(id))done(reject)(error)});
 });
 const {targetInfos}=await send('Target.getTargets'),target=(targetInfos||[]).find(info=>info.type==='page');
 if(!target)throw Error('no page');
 const {sessionId}=await send('Target.attachToTarget',{targetId:target.targetId,flatten:true});
 const page=(method,params,limit)=>send(method,params,sessionId,limit);
 // The tab may be behind another one: the page must still take the text.
 await page('Emulation.setFocusEmulationEnabled',{enabled:true}).catch(()=>{});
 return {
  get closed(){return closed},page,
  async run(name,...args){
   const reply=await page('Runtime.evaluate',{expression:call(name,...args),awaitPromise:true,returnByValue:true});
   if(reply.exceptionDetails)throw Error(reply.exceptionDetails.exception?.description?.split('\n')[0]||'page error');
   return reply.result?.value;
  },
  async close(){heard.dispose();over.dispose();end();await Promise.resolve(session.close()).catch(()=>{})},
 };
}

function create({vscode,request,pause=sleep,limits={}}){
 const wait={page:45000,login:600000,typed:8000,calm:1200,upload:240000,sent:25000,answer:7200000,...limits};
 const id=randomUUID(),busy=new Set(),opened=new WeakSet();let stopped=false,opening=Promise.resolve();

 // One at a time: a tab that is still opening for one question must not be taken by the next.
 function openTab(url){const tab=opening.then(()=>chooseTab(url)).then(found=>{busy.add(found);return found});opening=tab.catch(()=>{});return tab}
 async function chooseTab(url){
  // The project's own ChatGPT tab, or for a new chat one that stands on ChatGPT's first page.
  const wanted=chatId(url),known=vscode.window.browserTabs.find(tab=>!busy.has(tab)&&(wanted?chatId(tab.url)===wanted:/^https:\/\/chatgpt\.com\/?$/.test(tab.url)));
  if(known)return known;
  const tab=await vscode.window.openBrowserTab(url||HOME,{background:true,preserveFocus:true});opened.add(tab);return tab;
 }
 async function perform(job,say){
  const step=(stage,more)=>say({...(stage?{stage}:{}),...more});
  step('opening');
  let tab=await openTab(job.url),hands,sent=false,pressed=false,reused=!opened.has(tab);opened.delete(tab);
  const gone=()=>new Problem('The ChatGPT tab was closed or moved to another chat. '+outcome());
  const outcome=()=>sent?'The question was sent: use read to get the answer, do not send it again.':pressed?'The question may have been sent: use read before asking again.':'Nothing was sent.';
  // Reads the page. While it loads or reloads there is nothing to read for a moment.
  const look=async(...about)=>{for(let i=0;;i++){
   if(!vscode.window.browserTabs.includes(tab))throw gone();
   // A sign-in page of another site is never read or touched: only its address is known.
   if(!onChatGPT(tab.url)){await release();return {away:true}}
   try{hands=hands&&!hands.closed?hands:await control(tab);return await hands.run('look',...about)}catch(error){if(i>=8)throw hands?.closed?gone():new Problem('The ChatGPT page did not answer. '+outcome());await pause(500)}
  }};
  const until=async(test,limit,failure)=>{const end=Date.now()+limit;for(;;){const now=await look();if(await test(now))return now;if(Date.now()>=end)throw failure(now);await pause(700)}};
  const nothing=why=>new Problem(why+' Nothing was sent.');
  const release=async()=>{const held=hands;hands=undefined;await held?.close()};
  // An open tab cannot be brought forward, so the page is opened again in front and the hidden tab goes.
  const front=async()=>{
   await release();if(vscode.window.activeBrowserTab===tab)return;
   reused=false;const hidden=tab;tab=await vscode.window.openBrowserTab(job.url||HOME,{preserveFocus:false});busy.add(tab);busy.delete(hidden);await Promise.resolve(hidden.close()).catch(()=>{});
  };
  try{
   // ---- the page, signed in
   let outside=0,asked=false,level;const start=Date.now();let now;
   // While the page loads it shows Instant, and a message sent then is answered by Instant. The page is ready once the
   // user's account is there (their chats are listed) and the level has stood still, for longer when it says Instant.
   let since=0,first=0;
   const settled=n=>{
    if(n.old||!n.box||!n.ready||n.starting){first=since=0;return false}
    const time=Date.now();first=first||time;if(n.level!==level||!since){level=n.level;since=time}
    return time-since>=(/instant|^$/i.test(n.level)?wait.calm*5:wait.calm)&&(n.known||time-first>=wait.calm*6);
   };
   for(;;){
    now=await look();
    if(now.robot){await front();throw nothing('ChatGPT asks to confirm that you are a person. Do that in the ChatGPT tab, then ask again.')}
    const out=now.away||now.login;outside=out?outside+1:0;
    if(outside>=3&&now.ready!==false){
     step('login');
     if(!asked){asked=true;await front();void vscode.window.showInformationMessage('Log in to ChatGPT in this tab. Library goes on by itself once you are in.')}
     if(Date.now()-start>wait.login)throw nothing('Nobody logged in to ChatGPT. Log in to the ChatGPT tab in Library, then ask again.');
    }else if(!out&&settled(now))break;
    else if(!asked&&Date.now()-start>wait.page)throw nothing('The ChatGPT page did not open as expected. Look at the ChatGPT tab in Library.');
    if(say.cancelled)throw nothing('Stopped.');
    await pause(700);
   }
   if(asked)step('opening');
   const wanted=chatId(job.url),place=n=>chatId(HOME.slice(0,-1)+(n.path||''));
   // The project's own chat, and no other: the user can click another one in this tab at any time.
   const here=n=>{if(n.away||place(n)!==wanted)throw nothing('The ChatGPT tab moved to another chat.');return true};
   if(job.kind==='use'&&!wanted)throw new Problem('This is not the address of a ChatGPT chat. Nothing was changed.');
   if(wanted){
    if(place(now)!==wanted)await hands.page('Page.navigate',{url:job.url});
    // The user may have gone on with this chat in another browser. A tab that was open all along does not know that,
    // and a question sent from it would continue from the old point.
    else if(reused&&!now.busy&&!now.draft&&!now.attached){await hands.run('mark');await hands.page('Page.reload',{})}
    now=await until(n=>!n.away&&settled(n)&&place(n)===wanted&&(n.questions||n.answers.length),wait.page,()=>job.kind==='use'?new Problem('This ChatGPT chat did not open. Is the link right, and does the chat belong to the account you are logged in with? Nothing was changed.'):job.kind==='read'?new Problem('This project’s ChatGPT chat did not open. Look at the ChatGPT tab in Library.'):nothing('This project’s ChatGPT chat did not open. It may have been deleted: look at the ChatGPT tab, or ask with new_chat to start another one.'));
   }
   if(job.kind==='use')return {done:true,question:now.question,title:now.title,url:address()};
   let mine,count;
   if(job.kind==='read'){
    sent=true;now=await answered(wanted);
   }else{
    if(now.busy){step('thinking');now=await until(n=>{if(say.cancelled)throw nothing('Stopped.');return here(n)&&!n.busy},wait.answer,()=>nothing('ChatGPT is still busy with the message before this one.'))}
    here(now);
    if(now.draft||now.attached)throw nothing('There is something unfinished in the ChatGPT message box. Send it or clear it, then ask again.');
    const before=now;let attached=false;
    try{
     if(job.files.length){step('attaching');attached=true;await attach(job.files)}
     if(!await hands.run('focus'))throw nothing('The ChatGPT message box could not be used.');
     await hands.page('Input.insertText',{text:job.message});
     await until(async n=>here(n)&&await hands.run('holds',job.message)===true,wait.typed,()=>nothing('The message did not arrive in the ChatGPT box as written.'));
     let ready=0;await until(n=>{
      // The user can press Send in the tab while a file loads.
      if(!n.draft&&n.questions>before.questions)return pressed=true;
      if(say.cancelled)throw nothing('Stopped.');return (ready=here(n)&&n.send&&!n.uploading&&n.attached>=job.files.length?ready+1:0)>=(job.files.length?4:1)},wait.upload,()=>nothing(job.files.length?'ChatGPT did not finish taking the files.':'ChatGPT’s Send button did not become ready.'));
     // The service must know before it happens, and has the last word: a stopped or forgotten question is not sent.
     if(!pressed){
     let told;for(let i=0;i<8&&!told;i++)told=await step('sending')||void await pause(1000);
     if(!told)throw nothing('The Library service does not answer.');
     if(say.cancelled)throw nothing('Stopped.');
     here(await look());pressed=true;
     if(await hands.run('press',job.message)!==true){pressed=false;throw nothing('The text in the ChatGPT message box changed before it was sent.')}
     }
    }catch(error){
     if(!pressed){
      await hands?.run('clear',job.message).catch(()=>{});
      // The page is loaded anew, so that no file stays behind for the next message.
      if(attached){await hands?.page('Page.navigate',{url:job.url||HOME}).catch(()=>{});error=new Problem((error?.message||'It failed.')+' The attached files had already been handed to ChatGPT’s page; they were taken out of the message box.')}
     }
     throw error;
    }
    count=before.questions+1;
    const taken=n=>!n.away&&!n.draft&&(n.questions>before.questions||n.question!==before.question||n.answers.some(a=>!before.answers.includes(a)));
    now=await until(n=>taken(n)||n.trouble&&!n.draft,wait.sent,n=>new Problem(n.draft?'ChatGPT did not take the message. It is still in the box of the ChatGPT tab.':'It is not clear whether ChatGPT took the message. Look at the ChatGPT tab, and use read before asking again.'));
    mine=now.question;sent=true;await step('thinking',{sent:true});
    now=await answered(wanted);
   }
   const {text,id:mark,question}=await hands.run('take',mine,count);
   if(!text)throw new Problem('ChatGPT’s answer has no text. Look at the ChatGPT tab in Library.');
   await settle();
   return {done:true,answer:text,answer_id:mark,question,level:now.level,url:address()};

   // The answer to this question is whole once ChatGPT marks the turn as ended and the text stands still.
   async function answered(chat){
    let length=-1,still=0,adrift=0,silent=0;const end=Date.now()+wait.answer;
    for(;;){
     const n=await look(mine,count);
     if(n.away)throw gone();
     const at=place(n);if(chat&&at!==chat)throw gone();chat=at||chat;
     adrift=!chat&&n.path==='/'&&!n.questions&&!n.busy?adrift+1:0;if(adrift>=15)throw gone();
     if(n.lost)throw new Problem('The question was changed or removed in the ChatGPT tab, so its answer cannot be told apart. Use read to get the last answer in that chat.');
     if(n.trouble&&!n.busy)throw new Problem(`ChatGPT says: “${n.trouble}”. The question is in the chat: press Retry in the ChatGPT tab, then use read. Do not send it again.`);
     // A later question of the user in the same chat may be answered already or still running: this one is judged by its own turn.
     const ended=n.answer&&(n.complete===true||n.complete===undefined&&!n.busy&&n.length>0);
     silent=!ended&&!n.busy&&!n.length?silent+1:0;if(silent>=60)throw new Problem('ChatGPT stopped without an answer. The question is in the chat: look at the ChatGPT tab, then use read. Do not send it again.');
     step(n.answer&&n.length?'writing':'thinking',{url:address()});
     still=ended&&n.length===length?still+1:0;length=n.length;
     if(still>=(n.complete&&n.length?2:6))return n;
     if(Date.now()>=end)throw new Problem('ChatGPT is still working. Use read later to get the answer.');
     await pause(700);
    }
   }
  }catch(error){if(sent)await settle().catch(()=>{});throw error}
  finally{busy.delete(tab);await release()}

  // A new chat gets its address a moment after the first message. The project needs it to come back to this chat.
  async function settle(){for(let i=0;i<12&&!address()&&onChatGPT(tab.url)&&vscode.window.browserTabs.includes(tab);i++)await pause(700);if(address())step(undefined,{url:address()})}

  // Without what follows the id. A chat inside a ChatGPT project keeps that part of its address.
  function address(){const id=chatId(tab.url);return id?tab.url.slice(0,tab.url.indexOf('/c/'+id)+3+id.length):''}
  async function attach(files){
   const {root}=await hands.page('DOM.getDocument',{depth:0}),{nodeIds}=await hands.page('DOM.querySelectorAll',{nodeId:root.nodeId,selector:'input[type=file]'});
   for(const nodeId of nodeIds||[]){
    const {attributes=[]}=await hands.page('DOM.getAttributes',{nodeId}),accept=attributes[attributes.indexOf('accept')+1];
    // Some of the page's file fields take pictures only.
    if(attributes.includes('accept')&&/^\s*image\//.test(accept)&&!/(^|,)\s*(\*\/\*|application|text|\.)/.test(accept))continue;
    await hands.page('DOM.setFileInputFiles',{nodeId,files});return;
   }
   throw nothing('ChatGPT offers no way to attach files right now.');
  }
 }

 async function run(job){
  let last={},timer;
  const post=async body=>{const reply=await request('/api/chatgpt/report',{id:job.id,window:id,...body});if(reply?.cancelled||reply?.gone)say.cancelled=true;return reply};
  const say=fields=>{last={...last,...fields};return post(last).catch(()=>{})};
  timer=setInterval(()=>void say({}),5000);
  let outcome;
  try{outcome=await perform(job,say)}catch(error){outcome={error:error instanceof Problem?error.message:'Library could not use the ChatGPT tab: '+(error?.message||error)}}
  finally{clearInterval(timer)}
  // The answer is worth a few tries: the service may be restarting.
  for(let i=0;i<10;i++){try{await post({...last,...outcome});return}catch{await pause(1500)}}
 }
 async function loop(){
  let failures=0;
  while(!stopped){
   if(!vscode.workspace.isTrusted){await pause(5000);continue}
   try{const {job}=await request(`/api/chatgpt/work?window=${id}&wait=15`);failures=0;if(job)void run(job);else await pause(50)}
   catch{failures++;await pause(Math.min(10000,1000*2**Math.min(failures,5)))}
  }
 }
 /** Opens a chat behind the others, for a Library chat that shows the page itself. */
 let shown;
 async function show(url){
  const wanted=chatId(url);if(!wanted)throw Error('This is not a ChatGPT chat.');
  // A page that went to the sign-in or the first page instead is not left behind for each new try.
  if(shown&&vscode.window.browserTabs.includes(shown)&&!chatId(shown.url)&&!busy.has(shown)&&shown!==vscode.window.activeBrowserTab)await Promise.resolve(shown.close()).catch(()=>{});
  const there=vscode.window.browserTabs.some(tab=>chatId(tab.url)===wanted),tab=shown=await openTab(url);busy.delete(tab);opened.delete(tab);
  // It is open and cannot be seen: it failed to load.
  if(there){const hands=await control(tab);try{await hands.page('Page.reload',{})}finally{await hands.close()}return}
  for(let i=0;i<8;i++){await pause(700);if(!vscode.window.browserTabs.includes(tab))return;if(chatId(tab.url)!==wanted)throw Error('ChatGPT did not open this chat. Look at the ChatGPT tab: you may need to log in.')}
 }
 /** Before and after the page gets another size in a Library chat: what was read stays in view. */
 async function place(url,action){
  const wanted=chatId(url),tab=wanted&&vscode.window.browserTabs.find(tab=>chatId(tab.url)===wanted);if(!tab)return false;
  const hands=await control(tab);
  try{return Boolean(action==='keep'?await hands.run('keep'):await hands.run('show',action==='newest'))}finally{await hands.close()}
 }
 return {show,place,start(){if(typeof vscode.window.openBrowserTab==='function')void loop()},stop(){stopped=true},run};
}
module.exports={create,control,chatId};
