// Tells the app's core where the live ChatGPT page goes (libraryLivePage.ts there). While the chat moves, or something of it
// lies over the gap, the page gives way to its last picture: a native page cannot be cut off or covered by the chat.
export type PageState='live'|'still'|'elsewhere'|'other'|'missing';
export type Gap={left:number;top:number;width:number;height:number;radius:number};
export const SETTLE=140,PICTURE=1500,HANDOVER=120;
export type Size='small'|'medium';
/** Medium is most of the pane's height. What is left holds the title, the message box, the window's own bar and a strip to scroll the
 * chat by. Measured on the pane, as the chat itself changes its height with every line typed. */
export const pageHeight=(pane:number,size:Size='medium')=>Math.round(Math.max(240,size==='small'?Math.min(460,pane-470):Math.min(820,pane-320)));
type Env={url:string;say:(message:any)=>void;gap:()=>Gap;clear:()=>boolean;hidden:()=>boolean;onState:(state:PageState)=>void;onPicture:(url:string)=>void};
let owner:object|undefined;
export function createPlacement({url,say,gap,clear,hidden,onState,onPicture}:Env){
 const me={};let moving=false,shown=false,last='',settle:ReturnType<typeof setTimeout>|undefined,pictured=0;
 owner=me;
 const place=()=>{
  if(owner!==me)return;
  const message={action:'place',url,...gap(),live:!moving&&!hidden()&&clear()},key=JSON.stringify(message);
  if(key!==last){last=key;say(message)}
 };
 const picture=()=>{if(shown&&owner===me&&Date.now()-pictured>300){pictured=Date.now();say({action:'picture'})}};
 return {
  place,picture,
  /** The chat scrolls or changes its size. */
  move(){moving=true;place();clearTimeout(settle);settle=setTimeout(()=>{moving=false;place()},SETTLE)},
  hear(message:any){
   if(message?.type!=='libraryPage'||owner!==me)return;
   // One taken before the chat began to move no longer fits the place.
   if(message.picture&&!moving)onPicture(message.picture);
   if(message.state){shown=message.state==='live';onState(message.state);if(shown)setTimeout(picture,400)}
  },
  // The page can move on to the message that brings the answer: only a page nobody takes over is let go.
  stop(left?:()=>void){clearTimeout(settle);setTimeout(()=>{if(owner===me){owner=undefined;say({action:'leave'});left?.()}},HANDOVER)},
 };
}
