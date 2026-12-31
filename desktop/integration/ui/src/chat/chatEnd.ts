// Where a chat rests while it follows its end. That is its end, but a ChatGPT window there comes into full view instead when only
// quiet lines (its buttons, the run's status) stand below it.
export type Place={top:number;rest:number;height:number;view:number;page?:HTMLElement};
const room=(place:Place)=>place.height-place.view;
/** Is a scroll the reader's? With another size, or a finished message in the place of the live one, the browser moves the chat
 * too, but never up while the chat only grows. */
const moved=(now:Place,before?:Place)=>Boolean(before&&now.page===before.page&&(now.height===before.height&&now.view===before.view||room(now)>=room(before)&&now.top<before.top-1));
/** Does the chat still follow its end after a scroll? Also when the reader reached the end just as more text came. Not when the reader comes back up from below the window. */
export const follows=(following:boolean,now:Place,before?:Place,past?:HTMLElement)=>
 past&&past===now.page&&moved(now,before)&&now.top<before!.top&&now.top>now.rest+1?false:now.top>=now.rest-1||Boolean(before&&now.top>before.top&&now.top>=before.rest-1)||following&&!moved(now,before);
/** The window the reader has gone on below, which no longer holds the chat. */
export const passes=(past:HTMLElement|undefined,now:Place,before?:Place)=>moved(now,before)?now.top>now.rest+1?now.page:undefined:past;

const QUIET='.chatgpt-copy,.chat-message-actions,.activity-summary,details.chat-evidence:not([open])';
const quiet=(e:Element):boolean=>!(e as HTMLElement).offsetHeight||(e.matches('.chat-runtime')?[...e.children].every(quiet):e.matches(QUIET)&&!e.querySelector('[aria-expanded=true]'));
/** The chat's last ChatGPT window, if nothing to read or to answer follows it. */
export function lastWindow(area:HTMLElement){
 const page=[...area.querySelectorAll<HTMLElement>('.chatgpt-place')].at(-1);
 for(let e:Element|null|undefined=page;e&&e!==area;e=e.parentElement)for(let next=e.nextElementSibling;next;next=next.nextElementSibling)if(!quiet(next))return;
 return page;
}
export function restOf(area:HTMLElement,page=lastWindow(area)){
 const end=Math.max(0,area.scrollHeight-area.clientHeight);
 return page?Math.max(0,Math.min(end,Math.floor(area.scrollTop+page.getBoundingClientRect().top-area.getBoundingClientRect().top-8))):end;
}
export function placeOf(area:HTMLElement):Place{const page=lastWindow(area);return {top:area.scrollTop,rest:restOf(area,page),height:area.scrollHeight,view:area.clientHeight,page}}
