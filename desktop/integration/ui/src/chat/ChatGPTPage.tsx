import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {api,available,query} from '../api/client';
import {bare,ends,matching,splitAnswer} from './chatgptAnswer';
import {PICTURE,createPlacement,pageHeight,type PageState,type Size} from './chatgptPlacement';
import './chatgpt.css';

// Only the desktop app can lay the real page over the chat (libraryLivePage.ts in its core).
const host=()=>(globalThis as any).libraryPage as ((message:any)=>void)|undefined;
export const canShowPage=()=>Boolean(host());
// The page moves from message to message while an answer arrives: it stays maximized, or minimized, on the way. A new question
// opens a minimized one again. Small or medium is the reader's choice for every chat.
let wide='',hidden='';
const SIZE='library.chatgpt.size',chosen=():Size=>{try{return localStorage.getItem(SIZE)==='small'?'small':'medium'}catch{return 'medium'}};
type View='min'|Size|'max';
const VIEWS:[View,string,string][]=[['min','Minimize','Hide the page, keep this line'],['small','Small','Small window'],['medium','Medium','Medium window'],['max','Maximize','Fill the chat (Esc goes back)']];
const scroll=(url:string,place:'newest'|'keep'|'back'):Promise<unknown>=>((window as any).libraryRpc?.('placeChatGPT',{url,place})||Promise.resolve()).catch(()=>{});
/** A page that is still loading has no answer to go to yet. */
async function toNewest(url:string,wanted:()=>boolean){for(let i=0;i<8&&wanted()&&await scroll(url,'newest')!==true;i++)await new Promise(done=>setTimeout(done,700))}
/** The part of the gap that is not scrolled away or under the window's own bar, which stays at the top of the chat. */
function seen(gap:HTMLElement,area:HTMLElement|undefined){
 const r=gap.getBoundingClientRect(),a=area?.getBoundingClientRect(),bar=gap.parentElement!.querySelector('header')!.getBoundingClientRect(),top=Math.max(r.top,a?.top??r.top,area?bar.bottom:r.top),bottom=Math.min(r.bottom,a?.bottom??r.bottom);
 return {left:r.left,top,width:r.width,height:Math.max(0,bottom-top),above:top-r.top};
}
/** True when there is enough of it to read and nothing of the chat lies over it: the page would cover that. */
function clear(gap:HTMLElement,r:ReturnType<typeof seen>){
 if(r.width<120||r.height<120)return false;
 // Close enough together that no menu fits between two of them.
 const steps=(from:number,size:number,step:number)=>{const n=Math.ceil((size-12)/step);return Array.from({length:n+1},(_,i)=>from+6+(size-12)*i/n)};
 for(const x of steps(r.left,r.width,110))for(const y of steps(r.top,r.height,60)){const top=document.elementFromPoint(x,y);if(!top||!gap.contains(top))return false}
 return true;
}
function scroller(node:HTMLElement){let e=node.parentElement;while(e&&!/auto|scroll/.test(getComputedStyle(e).overflowY))e=e.parentElement;return e||document.documentElement}

/** The pane's last height: a window that takes another's place starts with it, so the chat does not shrink in between. */
let paneHeight=680;
/** The live ChatGPT page inside the chat. While the chat moves or something lies over it, its last picture stands in. */
export function ChatGPTPage({url,visible=true,onMissing}:{url:string;visible?:boolean;onMissing?:(missing:boolean)=>void}){
 const gap=useRef<HTMLDivElement>(null),[state,setState]=useState<PageState>('still'),[view,setView]=useState<View>(()=>wide===url?'max':hidden===url?'min':chosen()),[pane,setPane]=useState(paneHeight),[problem,setProblem]=useState('');
 const max=view==='max',min=view==='min',height=pageHeight(pane,view==='small'||max&&chosen()==='small'?'small':'medium');
 const show=(to:View)=>{wide=to==='max'?url:'';hidden=to==='min'?url:'';if(to==='small'||to==='medium')try{localStorage.setItem(SIZE,to)}catch{}if(to==='min')setState('still');setView(to)};
 // With another size the page goes back to what was read.
 const resized=useRef(false),resize=(to:View)=>{if(to===view)return;resized.current=true;void Promise.race([min?undefined:scroll(url,'keep'),new Promise(done=>setTimeout(done,400))]).then(()=>show(to))},gone=!min&&(state==='missing'||state==='elsewhere'||state==='other');
 useEffect(()=>{onMissing?.(state==='missing');if(gone&&max)show(chosen())},[state]);
 // The page opens at the newest answer.
 const opened=useRef('');
 useEffect(()=>{if(gone)opened.current='';if(state!=='live')return;if(opened.current!==url){opened.current=url;void toNewest(url,()=>opened.current===url)}else if(resized.current){resized.current=false;void scroll(url,'back')}},[state,url,view]);
 useLayoutEffect(()=>{
  const node=gap.current,say=host();if(!node||!say||!visible||min)return;
  const area=scroller(node);
  // The line with the last prompt floats at the top of the chat: it steps aside for the page.
  const aside=()=>{const line=area.querySelector('.chat-sticky-prompt>button') as HTMLElement|null,r=line?.getBoundingClientRect(),g=node.parentElement!.getBoundingClientRect();if(line&&r)line.style.visibility=!max&&g.top<r.bottom&&g.bottom>r.top?'hidden':''};
  let above=0;const part=()=>seen(node,max?undefined:area);
  const page=createPlacement({url,say,clear:()=>{aside();return clear(node,part())},hidden:()=>document.hidden,onState:setState,
   onPicture:picture=>{node.style.backgroundImage=`url("${picture}")`;node.style.backgroundPosition=`0 ${above}px`},
   gap:()=>{const r=part();above=r.above;return {left:r.left,top:r.top,width:r.width,height:r.height,radius:max?0:11}}});
  const fit=()=>{setPane(paneHeight=(area.closest('.wb-conversation')||area).clientHeight);page.move()},hear=(event:MessageEvent)=>page.hear(event.data);
  // A menu of the chat can open over the gap at any time. The pointer leaves the page before anyone can scroll the chat,
  // so the picture is fresh when it is needed.
  const watch=new ResizeObserver(fit),looking=setInterval(page.place,250),drawing=setInterval(page.picture,PICTURE);
  watch.observe(area);area.addEventListener('scroll',page.move,{passive:true});window.addEventListener('message',hear);document.addEventListener('mousemove',page.picture,{passive:true});
  fit();
  return()=>{area.querySelector<HTMLElement>('.chat-sticky-prompt>button')?.style.removeProperty('visibility');clearInterval(looking);clearInterval(drawing);watch.disconnect();area.removeEventListener('scroll',page.move);window.removeEventListener('message',hear);document.removeEventListener('mousemove',page.picture);page.stop(()=>{wide=''})};
 },[url,visible,view]);
 useEffect(()=>{if(!max)return;const close=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.stopPropagation();resize(chosen())}};window.addEventListener('keydown',close,true);return()=>window.removeEventListener('keydown',close,true)},[max]);
 const open=()=>{setProblem('');void (window as any).libraryRpc('showChatGPT',{url}).catch((e:any)=>setProblem(e?.message||'ChatGPT could not be opened.'))};
 // Maximized, it leaves its place in the chat free, so the chat does not move behind it.
 return <div className="chatgpt-place" style={max?{height:height+36}:undefined}><section className={'chatgpt-page'+(max?' is-max':'')} aria-label="ChatGPT">
  <header><span>ChatGPT</span><small>{{elsewhere:'Open in its own tab',other:'Shown in another chat',missing:'Not open'}[state as string]||''}</small>{state==='missing'?<button type="button" onClick={open}>Open here</button>:state==='other'?<button type="button" onClick={()=>setState('still')}>Show here</button>:state!=='elsewhere'&&VIEWS.map(([to,label,title])=><button key={to} type="button" title={title} aria-pressed={view===to} onClick={()=>resize(to)}>{label}</button>)}</header>
  {problem&&<p role="alert">{problem}</p>}
  <div ref={gap} className="chatgpt-gap" hidden={gone||min} style={max?undefined:{height}} onClick={()=>gap.current?.scrollIntoView({block:'nearest'})}/>
 </section></div>;
}

const answers=new Map<string,any>();
/** An agent's message with ChatGPT's answer: the page itself, the copied text folded below it, and the agent's own words around it.
 *  Only the chat the answer really came from is shown; `asking` is that chat while its answer is still on the way here. */
export function ChatGPTAnswer({text,folder,asking,visible,settled,render}:{text:string;folder:string;asking:string;visible:boolean;settled:boolean;render:(text:string)=>ReactNode}){
 const first=splitAnswer(text)!,head=[...bare(first.answer)].slice(0,80).join(''),key=folder+'\n'+head,[,redraw]=useState(0),[missing,setMissing]=useState(false),[open,setOpen]=useState<boolean>();
 useEffect(()=>{
  // An answer that begins like an older one is not among those already here: its end tells.
  if(!head||ends(text,answers.get(key)?.answers)||!available('/api/chatgpt/page'))return;let stopped=false;
  const timer=setTimeout(()=>{void api(query('/api/chatgpt/page',{folder,head:first.answer.slice(0,400)})).then(value=>{if(stopped)return;if(answers.size>200)answers.clear();answers.set(key,value);redraw(n=>n+1)}).catch(()=>{})},settled?0:500);
  return()=>{stopped=true;clearTimeout(timer)};
 },[key,settled]);
 const known=matching(text,answers.get(key)?.answers),url=known?.url||asking;
 if(!url)return <>{render(text)}</>;
 // What the agent wrote below the answer is never folded away with it: without a known end the text stays open.
 const {before,answer,after,whole}=splitAnswer(text,known?.tail)!,folded=!missing&&!(open??(settled&&!whole));
 return <>{before&&render(before)}<ChatGPTPage url={url} visible={visible} onMissing={setMissing}/>
  <div className="chatgpt-copy"><button type="button" aria-expanded={!folded} onClick={()=>setOpen(folded)} hidden={missing}>{folded?'Show':'Hide'} the copied text</button>{!folded&&render(answer)}</div>
  {after&&render(after)}</>;
}

/** The chat ChatGPT is answering in right now for this run. Kept a moment longer than the run, until the finished message has found its page. */
export function useAsking({folder,asked,running,visible}:{folder:string;asked:boolean;running:boolean;visible:boolean}){
 const [url,setUrl]=useState(''),shown=useRef(false);
 useEffect(()=>{if(!running)shown.current=false},[running]);
 useEffect(()=>{if(running)return;const timer=setTimeout(()=>setUrl(''),5000);return()=>clearTimeout(timer)},[running]);
 useEffect(()=>setUrl(''),[folder]);
 useEffect(()=>{
  if(!running||!asked||!visible||!folder||!canShowPage())return;let stopped=false,timer:ReturnType<typeof setTimeout>|undefined;
  const look=async()=>{if(!document.hidden&&available('/api/chatgpt/page'))try{const value=await api(query('/api/chatgpt/page',{folder}));if(!stopped&&value.asking&&value.url){if(!shown.current)hidden='';shown.current=true;setUrl(value.url)}}catch{}if(!stopped)timer=setTimeout(look,1500)};
  void look();return()=>{stopped=true;clearTimeout(timer)};
 },[folder,running,asked,visible]);
 return url;
}
/** Whether a run's event is this tool at work, in the words of Claude Code or of Codex. */
export const asksChatGPT=(event:{event:string;data?:any})=>event.event==='tool'&&(event.data?.server==='library_chatgpt'||String(event.data?.name||'').startsWith('mcp__library_chatgpt__'));
