"use strict";
// What Library reads and does on the ChatGPT page. library() is sent to the page as text, so it stands alone.
// ChatGPT changes its page now and then: everything that depends on how it is built is here.
function library(){
 const all=(selector,root=document)=>[...root.querySelectorAll(selector)];
 const seen=e=>Boolean(e)&&e.getClientRects().length>0;
 const label=e=>(e.getAttribute('aria-label')||e.dataset.testid||e.innerText||'').trim();
 const box=()=>all('form [role=textbox],#prompt-textarea,form textarea').find(seen);
 const typed=e=>e?('value' in e?e.value:e.innerText)||'':'';
 const button=pattern=>all('form button').find(e=>seen(e)&&pattern.test(label(e)));
 const send=()=>button(/^send\b/i);
 const off=e=>e.disabled||e.getAttribute('aria-disabled')==='true';
 const picker=()=>all('form button').find(e=>/model/i.test(e.getAttribute('aria-label')||''));
 // A big file is read for a while after it was taken; Send is active all along.
 const loading=()=>all('form [role=progressbar],form progress,form [aria-busy=true],form [class*=spin]').some(seen)||/(^|\n)(processing|uploading) /i.test(all('form').map(form=>[...form.querySelectorAll('*')].filter(e=>!e.children.length&&!e.closest('[role=textbox]')&&seen(e)).map(e=>e.innerText).join('\n')).join('\n'));
 const attached=()=>all('form button').filter(e=>seen(e)&&/^remove\b/i.test(label(e)));
 const stopping=()=>all('button').some(e=>seen(e)&&/^stop\b(?!.*(voice|dictat|read))/i.test(label(e)));
 const answers=()=>{const now=all('[data-chatgpt-assistant-response]');return now.length?now:all('[data-message-author-role=assistant]')};
 const questions=()=>{const now=all('[data-user-message-bubble]');return now.length?now:all('[data-message-author-role=user]')};
 const body=answer=>all('[data-response-body]',answer).at(-1)||answer;
 const idOf=answer=>body(answer).dataset.responseBody||answer.dataset.messageId||answer.dataset.chatgptSearchUnitKey||'';
 const after=(a,b)=>!b||Boolean(b.compareDocumentPosition(a)&Node.DOCUMENT_POSITION_FOLLOWING);
 // Only a finished answer has a body and is marked as final: while ChatGPT thinks, the turn itself already says "complete".
 // Without the marks, a page that shows no Stop button leaves it open, and the caller waits until nothing moves any more.
 const complete=answer=>answer.hasAttribute('data-final-response')&&answer.querySelector('[data-response-body]')&&answer.closest('[data-talvt-turn-state]')?.dataset.talvtTurnState!=='in_progress'?true:stopping()?false:undefined;
 const heading=answer=>all('h4',answer).filter(e=>!e.closest('[data-response-body]')).reduce((n,e)=>n+e.innerText.trim().length,0);
 const length=answer=>{const whole=body(answer);return Math.max(0,whole.innerText.trim().length-(whole===answer?heading(answer):0))};
 const plain=text=>text.replace(/\s+/g,'');

 // The question the caller means, by the text it is shown with, and the answer between it and the next one.
 // Without a text it is the last question. lost: the question is no longer in the chat.
 function turn(mine,count){
  const asked=questions(),question=mine==null?asked.at(-1):asked.filter(q=>q.innerText.trim()===mine).at(-1)||(asked.length===count?asked.at(-1):undefined);
  if(mine!=null&&!question)return {lost:true};
  const next=asked[asked.indexOf(question)+1],answer=answers().filter(a=>after(a,question)&&(!next||after(next,a))).at(-1);
  return {question,answer};
 }
 function look(mine,count){
  const {question:asked,answer:reply,lost=false}=turn(mine,count),main=document.querySelector('main')||document.body;
  // A link in an answer can say the same.
  const enter=all('button,a').some(e=>/^(log in|sign up|sign up for free)$/i.test((e.innerText||'').trim())&&seen(e)&&!e.closest('[data-turn-key],[data-chatgpt-assistant-response],[data-user-message-bubble],[data-message-author-role],form [role=textbox]'));
  const trouble=!reply&&!lost&&/(Unable to connect|Something went wrong[^\n]*|You.ve (?:hit|reached)[^\n]*|Too many requests[^\n]*|network error[^\n]*)/i.exec((asked?main.innerText.split(asked.innerText).at(-1):'')||'');
  return {old:Boolean(window.libraryOld),lost,title:(document.querySelector('[data-chat-title-menu]')?.innerText||document.title).trim(),path:location.pathname,ready:document.readyState==='complete',login:enter||/^\/auth\b/.test(location.pathname),
   robot:all('#challenge-form,iframe[src*="challenges.cloudflare.com"]').some(seen)||/^just a moment/i.test(document.title),
   box:Boolean(box()),draft:typed(box()).trim(),send:Boolean(send()&&!off(send())),busy:stopping(),
   attached:attached().length,uploading:loading(),questions:questions().length,answers:answers().map(idOf),
   question:asked?asked.innerText.trim():'',answer:reply?idOf(reply):'',length:reply?length(reply):0,complete:reply?complete(reply):undefined,
   // In a narrow window there is no list of chats; a chat that shows its messages is proof enough of the account.
   // While the page starts, the level is switched off and shows another one than the user's.
   level:(picker()?.innerText||'').trim(),starting:Boolean(picker()&&off(picker())),known:asked!==undefined||all('nav a[href*="/c/"]').length>0,
   trouble:trouble?trouble[0].slice(0,200):''};
 }
 // ---- the page as a window in a Library chat: a new size moves the text, so the place that was being read is found again
 const scroller=e=>{for(e=e?.parentElement;e;e=e.parentElement)if(e.scrollHeight>e.clientHeight+4&&/auto|scroll/.test(getComputedStyle(e).overflowY))return e;return document.scrollingElement};
 const HEADER=64;
 function scrollTo(e,edge='top',from=HEADER){const area=scroller(e),top=area===document.scrollingElement?0:area.getBoundingClientRect().top;area.scrollTop+=e.getBoundingClientRect()[edge]-top-from}
 /** Remembers what stands at the top now. */
 function keep(){const main=document.querySelector('main')||document.body,r=main.getBoundingClientRect(),e=document.elementFromPoint(r.left+r.width/2,Math.max(r.top,0)+HEADER+16);window.libraryPlace=e&&main.contains(e)&&e!==main?e:undefined}
 /** Goes back there, or else to the newest answer, or to the question that still waits for one. */
 function show(newest){
  const kept=window.libraryPlace;window.libraryPlace=undefined;
  if(!newest&&kept?.isConnected&&kept.getBoundingClientRect().height<innerHeight*3){scrollTo(kept);return true}
  // A chart stands before the text of an answer and not in it: the answer starts where the question ends.
  const asked=questions().at(-1),answer=answers().at(-1);if(asked)answer&&after(answer,asked)&&length(answer)?scrollTo(asked,'bottom',0):scrollTo(asked);return Boolean(asked);
 }
 /** Marks this copy of the page, to tell it from the one that is loaded next. */
 function mark(){window.libraryOld=true}
 function focus(){const e=box();e?.focus();return Boolean(e)&&(document.activeElement===e||e.contains(document.activeElement))}
 function holds(text){return plain(typed(box()))===plain(text)}
 /** Takes back what Library typed. Anything else in the box is the user's and stays. */
 function clear(text){for(const e of attached())e.click();const e=box();if(!e||!holds(text))return;e.focus();if('value' in e)e.select();else{const range=document.createRange();range.selectNodeContents(e);const chosen=getSelection();chosen.removeAllRanges();chosen.addRange(range)}document.execCommand('delete')}
 // Check and click are one step: what the user typed in the meantime is never sent.
 function press(text){const e=send();if(!e||e.disabled||!holds(text))return false;e.click();return true}

 // ---- the answer as Markdown
 function markdown(root){
  const inline=node=>[...node.childNodes].map(child=>part(child)).join('');
  const block=text=>'\n\n'+text.trim()+'\n\n';
  const indent=(text,mark)=>text.trim().split('\n').map((line,i)=>i?(line?' '.repeat(mark.length)+line:''):mark+line).join('\n');
  function part(node){
   if(node.nodeType===Node.TEXT_NODE)return node.data.replace(/\s+/g,' ');
   if(node.nodeType!==Node.ELEMENT_NODE||node.matches('[data-markdown-copy=exclude],button,svg,style,script,.sr-only'))return '';
   if(node.dataset.mathSource!==undefined){const tex=node.dataset.mathSource.trim();return node.dataset.mathDisplay==='true'?block('$$\n'+tex+'\n$$'):'$'+tex+'$'}
   const formula=node.matches('.katex,.katex-display,math')&&node.querySelector('annotation[encoding="application/x-tex"]');
   if(formula){const tex=formula.textContent.trim();return node.matches('.katex-display')||node.closest('.katex-display')?block('$$\n'+tex+'\n$$'):'$'+tex+'$'}
   const tag=node.tagName,wrap=(mark)=>{const text=inline(node);return text.trim()?mark+text.trim()+mark:text};
   if(tag==='BR')return '\n';
   if(tag==='HR')return block('---');
   // A block of code: ChatGPT draws it without a PRE.
   if(tag==='PRE'||tag==='CODE'&&(node.dataset.language!==undefined||node.textContent.includes('\n'))){
    const code=tag==='CODE'?node:node.querySelector('code')||node,name=code.dataset.language||/language-([\w+-]+)/.exec(code.className||'')?.[1]||'',text=code.textContent.replace(/\n$/,''),fence='`'.repeat(Math.max(3,...[...text.matchAll(/`+/g)].map(m=>m[0].length+1)));
    return block(fence+name+'\n'+text+'\n'+fence);
   }
   if(tag==='CODE')return '`'+node.textContent+'`';
   if(tag==='STRONG'||tag==='B')return wrap('**');
   if(tag==='EM'||tag==='I')return wrap('*');
   if(tag==='A'&&node.href)return `[${inline(node).replace(/!\[[^\]]*\]\([^)]*\)/g,'').trim()}](${node.href})`;
   if(tag==='IMG')return `![${node.alt||'image'}](${/^https:/.test(node.src)?node.src:''})`;
   if(/^H[1-6]$/.test(tag))return block('#'.repeat(+tag[1])+' '+inline(node).trim());
   if(tag==='BLOCKQUOTE')return block(inline(node).trim().split('\n').map(line=>('> '+line).trimEnd()).join('\n'));
   if(tag==='UL'||tag==='OL'){let n=node.start||1;return block([...node.children].map(item=>indent(inline(item).replace(/\n{3,}/g,'\n\n'),tag==='OL'?`${n++}. `:'- ')).join('\n'))}
   if(tag==='TABLE'){const rows=[...node.rows].map(row=>'| '+[...row.cells].map(cell=>inline(cell).trim().replace(/\|/g,'\\|').replace(/\n+/g,' ')).join(' | ')+' |');rows.splice(1,0,'|'+' --- |'.repeat(node.rows[0]?.cells.length||1));return block(rows.join('\n'))}
   return ['P','DIV','SECTION','ARTICLE','LI'].includes(tag)?block(inline(node)):inline(node);
  }
  return part(root).replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
 }
 // ChatGPT's own Copy button gives the exact text it wrote. What it would put on the clipboard is caught here, so the user's clipboard stays as it is.
 async function copied(answer){
  const turn=answer.closest('[data-turn-key],[data-testid^=conversation-turn],article')||answer.parentElement;
  const press=all('button',turn).filter(e=>/^copy( response| message)?$|^copy-turn-action/i.test(label(e))&&!e.closest('pre,[data-response-body],[data-user-message-bubble]')&&after(e,body(answer))).at(-1);
  if(!press||typeof Clipboard==='undefined')return '';
  let got='';const kept={exec:document.execCommand,write:Clipboard.prototype.write,text:Clipboard.prototype.writeText};
  document.execCommand=function(name,...rest){return /^copy$/i.test(name)||kept.exec.call(document,name,...rest)};
  Clipboard.prototype.writeText=async text=>{got=got||String(text)};
  Clipboard.prototype.write=async items=>{for(const item of items)if(item.types.includes('text/plain')){got=await (await item.getType('text/plain')).text();return}};
  try{press.click();for(let i=0;i<30&&!got;i++)await new Promise(done=>setTimeout(done,100))}
  finally{delete document.execCommand;Clipboard.prototype.write=kept.write;Clipboard.prototype.writeText=kept.text}
  return got.trim();
 }
 async function take(mine,count){
  const {question,answer}=turn(mine,count);if(!answer)return {text:'',id:''};
  const drawn=markdown(body(answer)),exact=await copied(answer).catch(()=>'');
  // The copy must be of this answer: it holds the words that are on the page.
  const words=text=>(text.match(/[\p{L}\p{N}]{4,}/gu)||[]),there=new Set(words(exact)),wanted=words(body(answer).innerText).filter(word=>!/^\d+$/.test(word)),kept=wanted.filter(word=>there.has(word)).length;
  const good=exact&&kept>=wanted.length*.6;
  return {text:good?exact:drawn,exact:Boolean(good),id:idOf(answer),question:question?.innerText.trim()||''};
 }
 return {look,keep,show,mark,focus,holds,clear,press,take,markdown};
}
/** The text to run in the page for one of the functions above. */
// The address is checked in the page itself: a tab can move to a sign-in page at any moment, and that is never read.
const call=(name,...args)=>`location.origin==='https://chatgpt.com'?(${library})()[${JSON.stringify(name)}](...${JSON.stringify(args)}):{away:true}`;
module.exports={library,call};
