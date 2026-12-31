import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {answerPart,ends,hasAnswer,matching,newestAnswer,splitAnswer} from './chatgptAnswer';
import {createPlacement,pageHeight} from './chatgptPlacement';
import {follows,passes} from './chatEnd';
import {ChatGPTAnswer,asksChatGPT,canShowPage} from './ChatGPTPage';

const URL_='https://chatgpt.com/c/4f6a79a0-2255-4d6a-b62a-8c87c5b4252b';
describe('ChatGPT’s answer in a message',()=>{
 it('is what stands under the line ChatGPT:, up to its known end',()=>{
  const text='I asked it.\n\n**ChatGPT:**\n\nLet $x = 1$.\n\n---\n\nSo it holds.\n\n---\n\nThis is my own note.';
  expect(splitAnswer(text,'Soitholds.')).toEqual({whole:true,before:'I asked it.',answer:'Let $x = 1$.\n\n---\n\nSo it holds.',after:'---\n\nThis is my own note.'});
  expect(splitAnswer(text)).toMatchObject({whole:false,after:''});
  expect(splitAnswer(text,'neversaid')).toMatchObject({whole:false,answer:expect.stringContaining('my own note')});
  expect(splitAnswer('ChatGPT:\nYes.\n\nYes. I agree.','Yes.')).toMatchObject({whole:true,answer:'Yes.',after:'Yes. I agree.'});
  expect(splitAnswer('ChatGPT:\nfirst\n\nChatGPT:\nsecond')).toEqual({whole:false,before:'ChatGPT:\nfirst',answer:'second',after:''});
  expect(['one','two','three'].map(end=>matching('ChatGPT:\nSame start, '+end,[{url:'2',tail:'two'},{url:'1',tail:'one'}])?.url)).toEqual(['1','2','2']);expect(matching('ChatGPT:\nx')).toBeUndefined();
  expect(['one','three'].map(end=>ends('ChatGPT:\nSame start, '+end,[{url:'2',tail:'two'},{url:'1',tail:'one'}]))).toEqual([true,false]);expect(ends('ChatGPT:\nx')).toBe(false);
  expect(answerPart([{text:'ChatGPT:\none'},{items:[]},{text:'ChatGPT:\ntwo'},{text:'done'}])).toBe(2);
  expect(answerPart([{text:'none'}])).toBe(-1);
  expect([hasAnswer('Ask ChatGPT: why'),hasAnswer('ChatGPT: yes'),hasAnswer('ok\nChatGPT:\nyes'),hasAnswer('ChatGPT:\r\nyes'),hasAnswer(undefined)]).toEqual([false,false,true,true,false]);
 });
 it('gets the page only where it is newest, and not from an earlier request while a new one is asked',()=>{
  const row=(role:string,text:string)=>({turn:{role},parts:[{text}]}),rows=[row('user','a'),row('assistant','ChatGPT:\none'),row('user','b'),row('assistant','ChatGPT:\ntwo'),row('assistant','done'),row('user','c')];
  expect([newestAnswer(rows,false),newestAnswer(rows,true),newestAnswer(rows.slice(0,5),true),newestAnswer([row('user','ChatGPT:\nx')],false)]).toEqual([3,-1,3,-1]);
 });
 it('stays plain text where no page can be shown',()=>{
  expect(canShowPage()).toBe(false);
  expect(renderToStaticMarkup(<ChatGPTAnswer text={'ChatGPT:\nyes'} folder="/work" asking="" visible settled render={text=><p>{text}</p>}/>)).toBe('<p>ChatGPT:\nyes</p>');
 });
});
it('knows its own tool in the words of both agents',()=>{
 expect([{event:'tool',data:{name:'mcp__library_chatgpt__ask'}},{event:'tool',data:{type:'mcpToolCall',server:'library_chatgpt',tool:'ask'}},{event:'tool',data:{name:'Bash',input:{command:'library_chatgpt'}}},{event:'tool_result',data:{server:'library_chatgpt'}},{event:'start'}].map(asksChatGPT)).toEqual([true,true,false,false,false]);
});
describe('the place of the page',()=>{
 let sent:any[],states:string[],pictures:string[],over=false,hidden=false,top=100;
 const placement=()=>createPlacement({url:URL_,say:m=>sent.push(m),gap:()=>({left:40,top,width:700,height:360,radius:11}),clear:()=>!over,hidden:()=>hidden,onState:s=>states.push(s),onPicture:p=>pictures.push(p)});
 const last=()=>sent.filter(m=>m.action==='place').at(-1),state=(p:any,value:string)=>p.hear({type:'libraryPage',state:value});
 beforeEach(()=>{vi.useFakeTimers();sent=[];states=[];pictures=[];over=hidden=false;top=100});
 afterEach(()=>{vi.advanceTimersByTime(1000);vi.useRealTimers()});
 it('follows the gap, gives way while the chat moves, and comes back when it rests',()=>{
  const page=placement();page.place();page.place();expect(sent).toEqual([{action:'place',url:URL_,left:40,top:100,width:700,height:360,radius:11,live:true}]);
  state(page,'live');vi.advanceTimersByTime(400);expect(sent.at(-1)).toEqual({action:'picture'});page.hear({type:'libraryPage',picture:'data:x'});expect(pictures).toEqual(['data:x']);
  top=60;page.move();expect(last()).toMatchObject({top:60,live:false});vi.advanceTimersByTime(100);top=20;page.move();vi.advanceTimersByTime(100);expect(last().live).toBe(false);
  vi.advanceTimersByTime(40);expect(last()).toMatchObject({top:20,live:true});page.stop();
 });
 it('never covers what the chat puts over the gap, and rests with a hidden chat',()=>{
  const page=placement();page.place();over=true;page.place();expect(last().live).toBe(false);over=false;page.place();expect(last().live).toBe(true);hidden=true;page.place();expect(last().live).toBe(false);page.stop();
 });
 it('takes a picture only of a page that is shown, and not without pause',()=>{
  const page=placement();page.picture();state(page,'still');page.picture();expect(sent).toEqual([]);
  state(page,'live');vi.advanceTimersByTime(1000);sent.length=0;page.picture();page.picture();expect(sent).toEqual([{action:'picture'}]);page.stop();
 });
 it('moves on to another message without being let go, and is let go in the end',()=>{
  const first=placement();first.place();first.stop();const second=placement();second.place();vi.advanceTimersByTime(1000);
  expect(sent.some(m=>m.action==='leave')).toBe(false);const before=sent.length;first.place();expect(sent.length).toBe(before);
  state(first,'live');expect(states).toEqual([]);let left=0;second.stop(()=>left++);expect(left).toBe(0);vi.advanceTimersByTime(1000);expect(left).toBe(1);expect(sent.at(-1)).toEqual({action:'leave'});
 });
});
describe('the window in the chat',()=>{
 it('takes most of the pane’s height',()=>{const of=(size?:'small')=>[500,740,920,1400].map(pane=>pageHeight(pane,size));expect(of()).toEqual([240,420,600,820]);expect(of('small')).toEqual([240,270,450,460])});
 it('keeps the chat at its end when a size changes, not when the reader moves up',()=>{
  const before={top:2622,rest:2622,height:3326,view:704};
  expect(follows(true,{top:2302,rest:2324,height:3051,view:727},before)).toBe(true);expect(follows(true,{...before,top:2422},before)).toBe(false);
  expect(follows(false,{top:2302,rest:2324,height:3051,view:727},before)).toBe(false);expect(follows(false,{...before,top:2621},before)).toBe(true);
  // Text streams in: a jump up is the reader's, more text below is not, and the end is reached where it was a moment ago.
  expect(follows(false,{top:2622,rest:2700,height:3404,view:704},{...before,top:1900})).toBe(true);expect(follows(false,{top:2300,rest:2700,height:3404,view:704},{...before,top:1900})).toBe(false);
  expect(follows(true,{top:1900,rest:2700,height:3404,view:704},before)).toBe(false);expect(follows(true,{top:2622,rest:2700,height:3404,view:704},before)).toBe(true);
 });
 it('lets the reader go on below the window',()=>{
  const page={} as HTMLElement,other={} as HTMLElement,at={top:500,rest:500,height:1400,view:700,page},below={...at,top:560};
  expect(passes(undefined,below,at)).toBe(page);expect(follows(true,below,at)).toBe(true);expect(passes(page,at,at)).toBeUndefined();
  expect(follows(true,{...at,top:540},below,page)).toBe(false);expect(follows(false,{...at,top:580},{...at,top:540},page)).toBe(true);
  // The browser moved the chat, not the reader.
  expect(passes(undefined,{...below,height:1500},at)).toBeUndefined();expect(passes(undefined,{...below,page:other},at)).toBeUndefined();expect(passes(page,{...below,height:1500},at)).toBe(page);
 });
});
