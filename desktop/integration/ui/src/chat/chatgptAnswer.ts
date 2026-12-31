// ChatGPT's answer as it stands in a message of the agent: under a line that says "ChatGPT:", with or without words of the agent around it.
const HEADING=/^[ \t]*(?:\*\*|__)?ChatGPT:(?:\*\*|__)?[ \t]*$/gm;
export const bare=(text:string)=>text.replace(/\s+/g,'');
export const hasAnswer=(text:unknown)=>String(text||'').search(new RegExp(HEADING.source,'m'))>=0;
/** Where the answer ends, by its last characters. Agents change spaces and line breaks, never the letters. */
function endOf(text:string,from:number,tail:string){
 let letters='';const at:number[]=[];
 for(let i=from;i<text.length;i++)if(!/\s/.test(text[i])){letters+=text[i];at.push(i)}
 // A short end can also stand in what the agent wrote below: then the first one counts.
 const found=tail.length<80?letters.indexOf(tail):letters.lastIndexOf(tail);return found<0?undefined:at[found+tail.length-1]+1;
}
/** The newest answer in a message. Without its known end (whole is false) the agent's own words can be in it too. */
export function splitAnswer(text:string,tail=''){
 const heading=[...text.matchAll(HEADING)].at(-1);if(!heading)return undefined;
 const start=heading.index!+heading[0].length,known=tail?endOf(text,start,tail):undefined,end=known??text.length;
 return {whole:known!==undefined,before:text.slice(0,heading.index).trim(),answer:text.slice(start,end).trim(),after:text.slice(end).trim()};
}
/** Of answers that begin alike, the one whose end is in the message; else the newest. */
export const matching=(text:string,answers:{url:string;tail:string}[]=[])=>answers.find(answer=>splitAnswer(text,answer.tail)?.whole)||answers[0];
/** Whether one of these answers is known to be this one, from its start to its end. */
export const ends=(text:string,answers:{url:string;tail:string}[]=[])=>answers.some(answer=>splitAnswer(text,answer.tail)?.whole);
/** The last part of a message that holds an answer: an agent can ask twice before it is done. */
export const answerPart=(parts:any[])=>parts.reduce((last,part,i)=>'text' in part&&hasAnswer(part.text)?i:last,-1);
/** Which message gets the page: the newest answer, or none while the current request has not brought its answer yet. */
export function newestAnswer(rows:{turn:any;parts:any[]}[],asking:boolean){
 for(let i=rows.length-1;i>=0;i--){
  if(rows[i].turn.role==='user'){if(asking)return -1;continue}
  if(rows[i].parts.some(part=>'text' in part&&hasAnswer(part.text)))return i;
 }
 return -1;
}
