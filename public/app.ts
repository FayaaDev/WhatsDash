import '@shoelace-style/shoelace/dist/components/button/button.js';
import '@shoelace-style/shoelace/dist/components/input/input.js';
import '@shoelace-style/shoelace/dist/components/textarea/textarea.js';
import '@shoelace-style/shoelace/dist/components/select/select.js';
import '@shoelace-style/shoelace/dist/components/option/option.js';
import '@shoelace-style/shoelace/dist/components/tag/tag.js';
import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';
import '@shoelace-style/shoelace/dist/components/dialog/dialog.js';
import '@shoelace-style/shoelace/dist/components/drawer/drawer.js';
import '@shoelace-style/shoelace/dist/translations/ar.js';
import { createIcons, Inbox, CircleDot, Clock3, CircleCheck, CalendarDays, HardDrive, ChevronRight, MessagesSquare, Headset, Search, RefreshCw, Download, ContactRound, ArrowUpRight, ArrowLeft, ArrowUp, PanelLeft, Ellipsis, PanelRight, X, Trash2, Plus, FileText, Image, Mic, Video, Users, Check, CheckCheck } from 'lucide';

type Chat = { jid:string; name:string; kind:string; phone:string; last_message_at:number|null; unread_count:number; preview:string; status:string; priority:string; assignee:string; follow_up:string|null; tags:string[]; about_text?:string; business_name?:string };
type Message = { event_id:string; ts:number; from_me:boolean; sender_name:string|null; text:string|null; media_type:string|null; message_type:string|null; media_title:string|null };
type Note = { id:number; body:string; created_at:string };
type Detail = { chat:Chat; messages:Message[]; notes:Note[]; hasMore:boolean; nextBefore:string|null };
type Status = { connected:boolean; archivePath:string; installed:boolean; syncing:boolean; lastSync:string|null; timezone:string; error?:string; counts:Record<string,number>; messageCount:number; contactCount:number };
const $ = <T extends HTMLElement = HTMLElement>(selector:string) => document.querySelector<T>(selector)!;
type Control = HTMLElement & { value:string; disabled:boolean; loading:boolean; updateComplete:Promise<boolean>; show:()=>void; hide:()=>void };
const icons = { Inbox, CircleDot, Clock3, CircleCheck, CalendarDays, HardDrive, ChevronRight, MessagesSquare, Headset, Search, RefreshCw, Download, ContactRound, ArrowUpRight, ArrowLeft, ArrowUp, PanelLeft, Ellipsis, PanelRight, X, Trash2, Plus, FileText, Image, Mic, Video, Users, Check, CheckCheck };
function drawIcons(){ createIcons({ icons, nameAttr:'data-icon', attrs:{'stroke-width':1.7,'aria-hidden':'true'} }); }
const escape = (value:unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const icon = (name:string) => `<i data-icon="${name}"></i>`;
const arabic = new Map<string,string>([
  ['Unknown date','تاريخ غير معروف'],['Dismiss','إغلاق'],['Request failed. Try again.','تعذر تنفيذ الطلب. حاول مرة أخرى.'],['Something went wrong. Please retry.','حدث خطأ ما. حاول مرة أخرى.'],
  ['Syncing WhatsApp…','جارٍ مزامنة واتساب…'],['Connected to WhatsApp','متصل بواتساب'],['Import needed','يلزم الاستيراد'],['Importing your history…','جارٍ استيراد سجلك…'],['Synced','تمت المزامنة'],['Local WhatsApp history','سجل واتساب المحلي'],
  ['Connect your WhatsApp history','اربط سجل واتساب'],['Import the WhatsApp Desktop storage on this Mac to open your support desk.','استورد بيانات واتساب لسطح المكتب على هذا الجهاز لفتح مكتب الدعم.'],['Import WhatsApp','استيراد واتساب'],['No matching conversations','لا توجد محادثات مطابقة'],['You’re all caught up','أنت على اطلاع بكل شيء'],['Try a name, phone number, or a different phrase.','جرّب اسماً أو رقم هاتف أو عبارة مختلفة.'],['Add a follow-up date in customer details to see it here.','أضف تاريخ متابعة في تفاصيل العميل لعرضه هنا.'],['Conversations with this status will appear here.','ستظهر هنا المحادثات التي تحمل هذه الحالة.'],['Show all conversations','عرض كل المحادثات'],['Media or service message','رسالة وسائط أو خدمة'],['High priority','أولوية عالية'],['Unread at last WhatsApp sync','غير مقروءة عند آخر مزامنة لواتساب'],
  ['Attachment','مرفق'],['Group member','عضو في المجموعة'],['Media metadata · open in WhatsApp','بيانات الوسائط · افتحها في واتساب'],['Service message','رسالة خدمة'],['Loading conversation…','جارٍ تحميل المحادثة…'],['Couldn’t open this conversation','تعذر فتح هذه المحادثة'],['Try again','حاول مرة أخرى'],['Back to inbox','العودة إلى الوارد'],
  ['Group conversation','محادثة مجموعة'],['WhatsApp conversation','محادثة واتساب'],['Reopen','إعادة فتح'],['Resolve','إكمال'],['Show customer details','عرض تفاصيل العميل'],['Local archive · messages are read-only','الأرشيف المحلي · الرسائل للقراءة فقط'],['Load earlier messages','تحميل رسائل أقدم'],['No messages in this archive yet.','لا توجد رسائل في هذا الأرشيف بعد.'],['Continue the conversation','أكمل المحادثة'],['Reply in WhatsApp. Sync here to bring the reply into your CRM.','رد عبر واتساب ثم قم بالمزامنة هنا لإضافة الرد إلى نظامك.'],['Open WhatsApp','فتح واتساب'],['Notes and support statuses are saved only in WhatsDash.','تُحفظ الملاحظات وحالات الدعم في منفذ فقط.'],['Customer details saved','تم حفظ تفاصيل العميل'],
  ['Customer details','تفاصيل العميل'],['Close customer details','إغلاق تفاصيل العميل'],['WhatsApp group','مجموعة واتساب'],['WhatsApp contact','جهة اتصال واتساب'],['Group · Local archive','مجموعة · الأرشيف المحلي'],['Contact · Local archive','جهة اتصال · الأرشيف المحلي'],['Group','مجموعة'],['Contact','جهة اتصال'],['Local archive','الأرشيف المحلي'],['Conversation','المحادثة'],['Status','الحالة'],['Conversation status','حالة المحادثة'],['Open','مفتوحة'],['Pending','قيد المتابعة'],['Resolved','مكتملة'],['Priority','الأولوية'],['Normal','عادية'],['High','عالية'],['Follow-up','المتابعة'],['Follow-up date','تاريخ المتابعة'],['Labels','التصنيفات'],['Add a label','أضف تصنيفاً'],['New label','تصنيف جديد'],['Internal notes','ملاحظات داخلية'],['A little context for your next conversation.','سياق بسيط لمحادثتك التالية.'],['Only visible in this workspace.','مرئية في مساحة العمل هذه فقط.'],['Add context, a request, or a next step…','أضف سياقاً أو طلباً أو خطوة تالية…'],['Internal note','ملاحظة داخلية'],['Add note','إضافة ملاحظة'],['Delete note','حذف الملاحظة'],['No notes yet. Keep the important details here.','لا توجد ملاحظات بعد. احتفظ بالتفاصيل المهمة هنا.'],['About this contact','عن جهة الاتصال'],['Note saved','تم حفظ الملاحظة'],['Note deleted','تم حذف الملاحظة'],
  ['WhatsApp archive is up to date','أرشيف واتساب محدّث'],['New WhatsApp messages synced','تمت مزامنة رسائل واتساب الجديدة'],['Your WhatsApp history is imported by','يتم استيراد سجل واتساب بواسطة'],['Notes, labels, and support statuses are stored separately in WhatsDash.','تُخزن الملاحظات والتصنيفات وحالات الدعم بشكل منفصل في منفذ.'],['Connection','الاتصال'],['Connected','متصل'],['Not connected','غير متصل'],['Messages','الرسائل'],['Contacts','جهات الاتصال'],['Last import','آخر استيراد'],['Not imported yet','لم يتم الاستيراد بعد'],['Archive location','موقع الأرشيف'],['Use “Sync WhatsApp” after new conversations. Unread counts reflect the last import; reading here does not mark messages read in WhatsApp.','استخدم «مزامنة واتساب» بعد المحادثات الجديدة. يعكس عدد غير المقروء آخر استيراد، ولا تؤدي القراءة هنا إلى تعليم الرسائل كمقروءة في واتساب.'],['Can’t reach your local archive','تعذر الوصول إلى أرشيفك المحلي'],['Check that the server is running, then reload this page.','تأكد من أن الخادم يعمل، ثم أعد تحميل الصفحة.'],['Reload','إعادة تحميل']
]);
function translateUi(root:ParentNode=document.body){
  const translate=(value:string)=>arabic.get(value.trim());
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  for(let node=walker.nextNode();node;node=walker.nextNode()){if(node.parentElement?.closest('[dir="auto"],[translate="no"]'))continue;const value=translate(node.textContent||'');if(value)node.textContent=value;}
  root.querySelectorAll<HTMLElement>('[aria-label],[placeholder],[title]').forEach(element=>{if(element.closest('[translate="no"]'))return;['aria-label','placeholder','title'].forEach(attribute=>{const value=translate(element.getAttribute(attribute)||'');if(value)element.setAttribute(attribute,value);});});
}
const title = (value:string) => ({all:'كل المحادثات',open:'مفتوحة',pending:'قيد المتابعة',resolved:'مكتملة',followups:'متابعات'}[value] || value.charAt(0).toUpperCase()+value.slice(1));
const date = (value:number|string|null, options:Intl.DateTimeFormatOptions = {month:'short',day:'numeric'}) => {
  if(!value) return 'Unknown date';
  const calendarDate=typeof value==='string'&&/^\d{4}-\d{2}-\d{2}(?:T12:00:00)?$/.test(value);
  const d = new Date(calendarDate?`${String(value).slice(0,10)}T12:00:00Z`:typeof value === 'number' ? value*1000 : value);
  const timeZone=calendarDate?'UTC':state?.timezone;
  return Number.isNaN(d.getTime()) ? 'Unknown date' : d.toLocaleDateString('ar-SA-u-nu-latn-ca-gregory',{...options,...(timeZone?{timeZone}:{})});
};
const clock = (value:number) => value > 0 ? new Date(value*1000).toLocaleTimeString('ar-SA-u-nu-latn',{hour:'2-digit',minute:'2-digit',...(state?.timezone?{timeZone:state.timezone}:{})}) : '';
function avatar(chat:Chat){ const tone=[...chat.jid].reduce((n,c)=>n+c.charCodeAt(0),0)%5; const initials=chat.name.split(/\s+/).slice(0,2).map(n=>Array.from(n)[0]).join(''); return `<div class="avatar tone-${tone}" aria-hidden="true">${chat.kind==='group'?icon('users'):escape(initials)}</div>`; }
let state:Status|null=null, chats:Chat[]=[], selected:Detail|null=null, filter='all', kind='all', query='', total=0, listVersion=0, detailVersion=0;
const drafts = new Map<string,string>();
let toastTimer:ReturnType<typeof setTimeout>;
function toast(message:string){ $('#toast').textContent=message; $('#toast').hidden=false; clearTimeout(toastTimer); toastTimer=setTimeout(()=>$('#toast').hidden=true,3500); }
function error(message:string){ $('#error-banner').innerHTML=`${escape(message)} <button id="dismiss-error">Dismiss</button>`; $('#error-banner').hidden=false; $('#dismiss-error').onclick=()=>$('#error-banner').hidden=true; }
async function api<T>(path:string, options:RequestInit={}):Promise<T>{ const response=await fetch(`/api${path}`,{...options,headers:{'Content-Type':'application/json',...options.headers}}); const data=response.status===204?null:await response.json(); if(!response.ok) throw new Error(data?.error || 'Request failed. Try again.'); return data; }
const endpoint=(jid:string)=>`/chats/${encodeURIComponent(jid)}`;
function report(e:unknown){error(e instanceof Error?e.message:'Something went wrong. Please retry.');}
async function refreshStatus(){
  state=await api<Status>('/status');
  document.querySelectorAll<HTMLElement>('[data-count]').forEach(el=>el.textContent=String(state!.counts[el.dataset.count!]??0));
  $('#sidebar-status').textContent=state.syncing?'Syncing WhatsApp…':state.connected?'Connected to WhatsApp':'Import needed';
  $('#sync-time').textContent=state.syncing?'Importing your history…':state.lastSync?`تمت المزامنة ${date(state.lastSync)} · ${clock(Date.parse(state.lastSync)/1000)}`:'Local WhatsApp history';
  $<Control>('#sync').loading=state.syncing;
  if(state.error) error(state.error);
}
function renderList(){
  $('#queue-total').textContent=total.toLocaleString();
  $('#queue-showing').textContent=`${chats.length} من ${total} محادثة`;
  $('#load-chats').hidden=chats.length>=total;
  if(!chats.length){
    $('#chat-list').innerHTML=!state?.connected?`<div class="empty">${icon('hard-drive')}<h3>Connect your WhatsApp history</h3><p>Import the WhatsApp Desktop storage on this Mac to open your support desk.</p>${!state?.installed?'<code>brew install openclaw/tap/wacrawl</code>':''}<sl-button id="empty-sync" variant="primary" size="small">Import WhatsApp</sl-button></div>`:`<div class="empty">${icon('inbox')}<h3>${query?'No matching conversations':'You’re all caught up'}</h3><p>${query?'Try a name, phone number, or a different phrase.':filter==='followups'?'Add a follow-up date in customer details to see it here.':'Conversations with this status will appear here.'}</p><sl-button id="reset-filters" size="small">Show all conversations</sl-button></div>`;
    $('#empty-sync')?.addEventListener('click',sync); $('#reset-filters')?.addEventListener('click',()=>{query='';$<Control>('#search').value='';kind='all';setFilter('all');document.querySelectorAll<HTMLElement>('[data-kind]').forEach(el=>el.classList.toggle('active',el.dataset.kind==='all'));});
  } else {
    $('#chat-list').innerHTML=chats.map(c=>`<button class="chat-row ${selected?.chat.jid===c.jid?'selected':''}" data-jid="${escape(c.jid)}" aria-pressed="${selected?.chat.jid===c.jid}">${avatar(c)}<div class="chat-copy"><div class="chat-line"><span class="chat-name" dir="auto">${escape(c.name)}</span><time class="chat-date">${date(c.last_message_at)}</time></div><div class="chat-preview" dir="auto">${escape(c.preview || 'Media or service message')}</div><div class="chat-meta"><b class="status-dot ${c.status}"></b><span>${title(c.status)}</span>${c.follow_up?`<span>· ${date(c.follow_up+'T12:00:00')}</span>`:''}${c.priority==='high'?'<span class="urgent">High priority</span>':''}${c.unread_count?`<span class="unread" title="Unread at last WhatsApp sync">${c.unread_count}</span>`:''}</div></div></button>`).join('');
     document.querySelectorAll<HTMLElement>('[data-jid]').forEach(el=>el.onclick=()=>openChat(el.dataset.jid!));
  }
  drawIcons();
}
async function loadChats(append=false){
  const version=++listVersion;
  $<Control>('#load-chats').loading=true;
  try {const result=await api<{chats:Chat[];total:number}>(`/chats?${new URLSearchParams({q:query,status:filter,kind,offset:String(append?chats.length:0),limit:'60'})}`);if(version!==listVersion)return;chats=append?[...chats,...result.chats]:result.chats;for(const chat of result.chats)contextNames.set(chat.jid,chat.name);total=result.total;renderList();}
  catch(e){if(version===listVersion)report(e);}finally{if(version===listVersion)$<Control>('#load-chats').loading=false;}
}
function setFilter(value:string){filter=value;$<Control>('#status-filter').value=value;void loadChats();}
function renderMessages(messages:Message[]){
  let previous='';
  return messages.map(m=>{const day=date(m.ts,{month:'long',day:'numeric',year:'numeric'});const divider=previous!==day?`<div class="day-separator"><span>${day}</span></div>`:'';previous=day;const type=m.media_type || m.message_type || 'Attachment';const attachment=m.media_type||(!m.text&&m.message_type&&m.message_type!=='text');return `${divider}<article class="message ${m.from_me?'mine':''}"><div class="bubble">${!m.from_me&&selected?.chat.kind==='group'?`<div class="sender" dir="auto">${escape(m.sender_name || 'Group member')}</div>`:''}${attachment?`<div class="attachment">${icon(/image/i.test(type)?'image':/audio|voice/i.test(type)?'mic':/video/i.test(type)?'video':'file-text')}<div><span dir="auto">${escape(m.media_title || title(type))}</span><br><sl-button size="small" class="download-media" data-event-id="${escape(m.event_id)}" data-chat-jid="${escape(selected!.chat.jid)}" aria-label="تنزيل المرفق"><i slot="prefix" data-icon="download"></i><span>تنزيل المرفق</span></sl-button><small class="download-status" role="status" aria-live="polite"></small></div></div>`:''}${m.text?`<div class="message-text" dir="auto">${escape(m.text)}</div>`:!attachment?'<div class="message-text">Service message</div>':''}<div class="message-time">${clock(m.ts)}${m.from_me?icon('check'):''}</div></div></article>`;}).join('');
}
async function openChat(jid:string){
  if(busyNavigation())return;
  view='chat';activeSession=null;selected=null;contextJids=[jid];agentHistory.length=0;
  $<Control>('#agent-input').value='';hideMentions();$<Control>('#crm-drawer').hide();$('#agent-error').hidden=true;$('#agent-progress').textContent='';
  renderAgentMessages();renderContexts();setView();closeNavigation();
  const version=++detailVersion; $('#conversation').innerHTML='<div class="empty"><sl-spinner></sl-spinner><p>Loading conversation…</p></div>';
  try{const detail=await api<Detail>(endpoint(jid));if(version!==detailVersion)return;selected=detail;contextNames.set(jid,detail.chat.name);$('#page-title').textContent=detail.chat.name;renderConversation();renderInspector();renderContexts();renderList();$<Control>('#agent-input').focus();}
  catch(e){if(version!==detailVersion)return;report(e);$('#conversation').innerHTML='<div class="empty"><h3>Couldn’t open this conversation</h3><sl-button id="retry-chat">Try again</sl-button> <sl-button id="back-to-list">Back to inbox</sl-button></div>';$('#retry-chat').onclick=()=>openChat(jid);$('#back-to-list').onclick=()=>{closeNavigation();$('#navigation').classList.add('navigation-open');$('#open-navigation').setAttribute('aria-expanded','true');};}
}
function renderConversation(){
  if(!selected)return;const c=selected.chat;
  const phone=(c.phone || (c.jid.endsWith('@s.whatsapp.net')?c.jid.split('@')[0]:''))?.replace(/\D/g,'');
  const href=phone?`whatsapp://send?phone=${encodeURIComponent(phone)}`:'whatsapp://';
  $('#conversation').innerHTML=`<header class="conversation-header"><button class="icon-button mobile-back" aria-label="Back to inbox">${icon('arrow-left')}</button>${avatar(c)}<div class="conversation-title"><h2 dir="auto">${escape(c.name)}</h2><p>${c.kind==='group'?'Group conversation':'WhatsApp conversation'} · ${title(c.status)}</p></div><sl-button id="resolve" size="small" variant="${c.status==='resolved'?'default':'primary'}">${icon(c.status==='resolved'?'circle-dot':'check')} <span>${c.status==='resolved'?'Reopen':'Resolve'}</span></sl-button><button class="icon-button detail-toggle" aria-label="Show customer details">${icon('panel-right')}</button></header><div class="messages"><div class="history-notice">${icon('hard-drive')} Local archive · messages are read-only</div><div class="older-wrap"><sl-button id="older" size="small" ${selected.hasMore?'':'hidden'}>Load earlier messages</sl-button></div><div id="message-items">${selected.messages.length?renderMessages(selected.messages):'<div class="empty">No messages in this archive yet.</div>'}</div></div><footer class="reply-handoff"><div><div><strong>Continue the conversation</strong><p>Reply in WhatsApp. Sync here to bring the reply into your CRM.</p></div><sl-button size="small" href="${href}" variant="primary">Open WhatsApp<i slot="suffix" data-icon="arrow-up-right"></i></sl-button></div><div class="handoff-foot">Notes and support statuses are saved only in WhatsDash.</div></footer>`;
  $('.mobile-back').onclick=()=>{$('#navigation').classList.add('navigation-open');$('#open-navigation').setAttribute('aria-expanded','true');};$('.detail-toggle').innerHTML=icon('ellipsis');$('.detail-toggle').onclick=()=>void showInspector();
  $('#resolve').onclick=()=>void patchChat({status:c.status==='resolved'?'open':'resolved'});
  $('#older').onclick=loadOlder;drawIcons();$('.messages').scrollTop=$('.messages').scrollHeight;
}
async function loadOlder(){if(!selected?.nextBefore)return;const jid=selected.chat.jid;const button=$<Control>('#older');button.loading=true;try{const page=await api<Pick<Detail,'messages'|'hasMore'|'nextBefore'>>(`${endpoint(jid)}/messages?before=${encodeURIComponent(selected.nextBefore)}`);if(selected?.chat.jid!==jid)return;const box=$('.messages'),height=box.scrollHeight;selected.messages=[...page.messages,...selected.messages];selected.hasMore=page.hasMore;selected.nextBefore=page.nextBefore;$('#message-items').innerHTML=renderMessages(selected.messages);button.hidden=!page.hasMore;drawIcons();box.scrollTop+=box.scrollHeight-height;}catch(e){report(e);}finally{button.loading=false;}}
async function patchChat(patch:Partial<Chat>){if(!selected)return;const jid=selected.chat.jid;try{const chat=await api<Chat>(endpoint(jid),{method:'PATCH',body:JSON.stringify(patch)});if(selected?.chat.jid===jid){selected.chat=chat;const scroll=$('.messages')?.scrollTop;if(view==='chat'){renderConversation();if(scroll!==undefined)$('.messages').scrollTop=scroll;}renderInspector();}await Promise.all([loadChats(),refreshStatus()]);toast('Customer details saved');}catch(e){report(e);if(selected?.chat.jid===jid)renderInspector();}}
function renderInspector(){
  if(!selected)return;const c=selected.chat;
  $('#inspector').innerHTML=`<div class="inspector-top">Customer details${icon('contact-round')}<button class="icon-button inspector-close" aria-label="Close customer details">${icon('x')}</button></div><div class="profile">${avatar(c)}<h2 dir="auto">${escape(c.name)}</h2><p>${escape(c.phone || (c.jid.endsWith('@s.whatsapp.net')?'+'+c.jid.split('@')[0]:c.kind==='group'?'WhatsApp group':'WhatsApp contact'))}</p><span class="profile-type">${c.kind==='group'?'Group':'Contact'} · Local archive</span></div><section class="inspector-section"><h3>Conversation</h3><div class="field"><label for="status-select">Status</label><sl-select id="status-select" size="small" value="${c.status}" aria-label="Conversation status"><sl-option value="open">Open</sl-option><sl-option value="pending">Pending</sl-option><sl-option value="resolved">Resolved</sl-option></sl-select></div><div class="field"><label for="priority-select">Priority</label><sl-select id="priority-select" size="small" value="${c.priority}" aria-label="Priority"><sl-option value="normal">Normal</sl-option><sl-option value="high">High</sl-option></sl-select></div><div class="field"><label for="follow-up">Follow-up</label><input id="follow-up" aria-label="Follow-up date" type="date" value="${escape(c.follow_up || '')}"></div></section><section class="inspector-section"><h3>Labels</h3><div class="tags">${c.tags.map((t,i)=>`<sl-tag size="small" removable data-tag="${i}">${escape(t)}</sl-tag>`).join('')}</div><form id="tag-form" class="tag-form"><sl-input id="tag-input" size="small" placeholder="Add a label" aria-label="New label" maxlength="60"></sl-input><sl-button type="submit" size="small" aria-label="Add label">${icon('plus')}</sl-button></form></section><section class="inspector-section"><h3>Internal notes</h3><p class="note-help">A little context for your next conversation.<br>Only visible in this workspace.</p><form id="note-form" class="note-form"><sl-textarea id="note-input" placeholder="Add context, a request, or a next step…" aria-label="Internal note" rows="3" resize="vertical" maxlength="10000"></sl-textarea><div class="note-actions"><sl-button id="save-note" type="submit" size="small" variant="primary">Add note</sl-button></div></form><div id="notes">${selected.notes.length?selected.notes.map(n=>`<article class="note"><p dir="auto">${escape(n.body)}</p><footer><time>${date(n.created_at,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time><button class="icon-button" data-delete-note="${n.id}" aria-label="Delete note">${icon('trash-2')}</button></footer></article>`).join(''):'<p class="no-notes">No notes yet. Keep the important details here.</p>'}</div></section>${c.about_text||c.business_name?`<section class="inspector-section"><h3>About this contact</h3><p class="about" dir="auto">${escape(c.business_name || '')}<br>${escape(c.about_text || '')}</p></section>`:''}`;
  $<Control>('#note-input').value=drafts.get(c.jid)||'';
  $('#note-input').addEventListener('sl-input',()=>drafts.set(c.jid,$<Control>('#note-input').value));
  $('.inspector-close').onclick=()=>$<Control>('#crm-drawer').hide();
  const assignment=document.createElement('div');assignment.className='field';assignment.innerHTML=`<label for="assignee">المسؤول</label><sl-input id="assignee" size="small" aria-label="المسؤول" maxlength="120" placeholder="اسم المسؤول" value="${escape(c.assignee)}"></sl-input>`;$('#status-select').parentElement!.after(assignment);
  $('#assignee').addEventListener('sl-change',()=>void patchChat({assignee:$<Control>('#assignee').value}));
  if(view==='agent'&&contextJids.length>1){const picker=document.createElement('div');picker.className='inspector-context';picker.innerHTML=`<sl-select id="inspect-context" label="تفاصيل المحادثة" value="${escape(c.jid)}">${contextJids.map(jid=>`<sl-option value="${escape(jid)}">${escape(contextNames.get(jid)||jid)}</sl-option>`).join('')}</sl-select>`;$('#inspector').prepend(picker);$('#inspect-context').addEventListener('sl-change',()=>void showInspector($<Control>('#inspect-context').value));}
  $('#status-select').addEventListener('sl-change',()=>patchChat({status:$<Control>('#status-select').value}));
  $('#priority-select').addEventListener('sl-change',()=>patchChat({priority:$<Control>('#priority-select').value}));
  $('#follow-up').onchange=()=>patchChat({follow_up:$<HTMLInputElement>('#follow-up').value||null});
  $('#tag-form').onsubmit=e=>{e.preventDefault();const tag=$<Control>('#tag-input').value.trim();if(tag)void patchChat({tags:[...new Set([...c.tags,tag])]});};
  document.querySelectorAll<HTMLElement>('[data-tag]').forEach(el=>el.addEventListener('sl-remove',()=>patchChat({tags:c.tags.filter((_,i)=>i!==Number(el.dataset.tag))})));
  $('#note-form').onsubmit=async e=>{e.preventDefault();const input=$<Control>('#note-input'),button=$<Control>('#save-note'),body=input.value.trim();if(!body){input.focus();return;}button.loading=true;try{const note=await api<Note>(`${endpoint(c.jid)}/notes`,{method:'POST',body:JSON.stringify({body})});if((drafts.get(c.jid)||'').trim()===body)drafts.delete(c.jid);if(selected?.chat.jid===c.jid){selected.notes.unshift(note);renderInspector();}toast('Note saved');}catch(e){report(e);}finally{button.loading=false;}};
  document.querySelectorAll<HTMLElement>('[data-delete-note]').forEach(el=>el.onclick=async()=>{const id=Number(el.dataset.deleteNote);try{await api(`/notes/${id}`,{method:'DELETE'});if(selected?.chat.jid===c.jid){selected.notes=selected.notes.filter(n=>n.id!==id);renderInspector();}toast('Note deleted');}catch(e){report(e);}});
  drawIcons();
}
async function sync(){
  $<Control>('#sync').loading=true;$('#error-banner').hidden=true;
  try{await api('/sync',{method:'POST'});await refreshStatus();const poll=setInterval(async()=>{try{await refreshStatus();if(!state?.syncing){clearInterval(poll);await loadChats();await refreshSelected();if(!state?.error)toast('WhatsApp archive is up to date');}}catch(e){clearInterval(poll);$<Control>('#sync').loading=false;report(e);}},1500);}catch(e){$<Control>('#sync').loading=false;report(e);}
}
async function refreshSelected(){
  if(!selected)return;
  const jid=selected.chat.jid,version=detailVersion;
  const detail=await api<Detail>(endpoint(jid));
  if(selected?.chat.jid!==jid||version!==detailVersion)return;
  selected=detail;if(view==='chat')renderConversation();renderInspector();renderList();
}
async function refreshFromArchive(){
  const previousSync=state?.lastSync;
  await refreshStatus();
  if(!state?.lastSync || state.lastSync===previousSync)return;
  await loadChats();
  if(!selected)return;
  const jid=selected.chat.jid, messages=$('.messages');
  const atNewest=!messages||messages.scrollHeight-messages.scrollTop-messages.clientHeight<32;
  const version=detailVersion;
  const detail=await api<Detail>(endpoint(jid));
  if(selected?.chat.jid!==jid||version!==detailVersion)return;
  selected=detail;
  if(view==='chat')renderConversation();
  renderInspector();
  renderList();
  if(!atNewest)toast('New WhatsApp messages synced');
}
$('#status-filter').addEventListener('sl-change',()=>setFilter($<Control>('#status-filter').value));
$('#kind-filter').addEventListener('sl-change',()=>{kind=$<Control>('#kind-filter').value;void loadChats();});
let searchTimer:ReturnType<typeof setTimeout>;
$('#search').addEventListener('sl-input',()=>{clearTimeout(searchTimer);query=$<Control>('#search').value;searchTimer=setTimeout(()=>void loadChats(),200);});
$('#search').addEventListener('sl-clear',()=>{clearTimeout(searchTimer);query='';void loadChats();});
$('#load-chats').onclick=()=>void loadChats(true);$('#sync').onclick=sync;
$('#connection-button').onclick=()=>{if(!state)return;$('#archive-info').innerHTML=`<p>Your WhatsApp history is imported by <strong>wacrawl</strong>. Notes, labels, and support statuses are stored separately in WhatsDash.</p><dl><dt>Connection</dt><dd>${state.connected?'Connected':'Not connected'}</dd><dt>Messages</dt><dd>${state.messageCount.toLocaleString()}</dd><dt>Contacts</dt><dd>${state.contactCount.toLocaleString()}</dd><dt>Last import</dt><dd>${state.lastSync?date(state.lastSync,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'Not imported yet'}</dd></dl><p><strong>Archive location</strong><br><code>${escape(state.archivePath)}</code></p><p>Use “Sync WhatsApp” after new conversations. Unread counts reflect the last import; reading here does not mark messages read in WhatsApp.</p>`;$<Control>('#archive-dialog').show();};
$('#close-archive').onclick=()=>$<Control>('#archive-dialog').hide();
type LinkedStatus = { state:'disconnected'|'connecting'|'pairing'|'connected'|'reconnecting'|'error'; qr:string|null; error?:string };
const linkedLabels:Record<LinkedStatus['state'],string>={disconnected:'واتساب غير مرتبط',connecting:'جارٍ الاتصال بواتساب…',pairing:'امسح الرمز باستخدام هاتفك لربط واتساب',connected:'واتساب مرتبط وجاهز لتنزيل المرفقات',reconnecting:'جارٍ إعادة الاتصال بواتساب…',error:'تعذر الاتصال بواتساب. حاول الربط مرة أخرى.'};
const downloadErrors:Record<string,string>={not_connected:'اربط واتساب أولاً، ثم أعد محاولة التنزيل.',account_mismatch:'الحساب المرتبط لا يطابق الأرشيف. ألغِ الربط واربط حساب الأرشيف نفسه.',metadata_unavailable:'لم تصل بيانات هذا المرفق إلى الجهاز المرتبط. افتح المحادثة على هاتفك ثم حاول مرة أخرى؛ قد لا تتوفر المرفقات القديمة.',message_not_found:'هذه الرسالة غير موجودة أو لم تعد متاحة.',download_failed:'تعذر استرجاع المرفق، ولم نتمكن من التحقق من توفره. تحقق من الاتصال وافتح المرفق على هاتفك، ثم حاول مرة أخرى.',file_too_large:'حجم المرفق يتجاوز الحد المتاح للتنزيل (100 ميغابايت).',download_timeout:'انتهت مهلة التنزيل أو انقطع الاتصال. حاول مرة أخرى.'};
let linkedPoll:ReturnType<typeof setTimeout>|undefined, linkedVersion=0, linkedBusy=false;
function renderLinked(status:LinkedStatus){
  $('#whatsapp-status').textContent=linkedLabels[status.state];
  const qr=$<HTMLImageElement>('#whatsapp-qr');qr.hidden=!status.qr;if(status.qr)qr.src=status.qr;else qr.removeAttribute('src');
  $('#whatsapp-connect').hidden=!['disconnected','error'].includes(status.state);
  $('#whatsapp-disconnect').hidden=status.state==='disconnected';
  $('#whatsapp-error').hidden=!status.error;$('#whatsapp-error').textContent=status.error?linkedLabels.error:'';
  $('#linked-device').textContent=status.state==='connected'?'واتساب مرتبط · إدارة الاتصال':'ربط واتساب لتنزيل المرفقات';
}
async function pollLinked(version:number){
  try{const status=await api<LinkedStatus>('/whatsapp');if(version!==linkedVersion)return;renderLinked(status);}
  catch{if(version===linkedVersion){$('#whatsapp-error').hidden=false;$('#whatsapp-error').textContent='تعذر فحص الاتصال. تأكد من تشغيل الخادم.';}}
  if(version===linkedVersion)linkedPoll=setTimeout(()=>void pollLinked(version),2000);
}
function showLinked(){
  clearTimeout(linkedPoll);const version=++linkedVersion;
  $('#whatsapp-status').textContent='جارٍ فحص الاتصال…';$('#whatsapp-error').hidden=true;
  const qr=$<HTMLImageElement>('#whatsapp-qr');qr.hidden=true;qr.removeAttribute('src');
  $('#whatsapp-connect').hidden=true;$('#whatsapp-disconnect').hidden=true;
  $<Control>('#whatsapp-dialog').show();void pollLinked(version);
}
async function changeLinked(method:'POST'|'DELETE'){
  if(linkedBusy)return;linkedBusy=true;
  const button=$<Control>(method==='POST'?'#whatsapp-connect':'#whatsapp-disconnect');button.loading=true;
  $<Control>('#whatsapp-connect').disabled=true;$<Control>('#whatsapp-disconnect').disabled=true;
  clearTimeout(linkedPoll);const version=++linkedVersion;
  try{const status=await api<LinkedStatus>(method==='POST'?'/whatsapp/connect':'/whatsapp',{method});if(version===linkedVersion)renderLinked(status);}
  catch{if(version===linkedVersion){$('#whatsapp-error').hidden=false;$('#whatsapp-error').textContent='تعذر تحديث الاتصال. حاول مرة أخرى.';}}
  finally{linkedBusy=false;button.loading=false;$<Control>('#whatsapp-connect').disabled=false;$<Control>('#whatsapp-disconnect').disabled=false;if(version===linkedVersion)linkedPoll=setTimeout(()=>void pollLinked(version),2000);}
}
$('#linked-device').onclick=showLinked;
$('#whatsapp-connect').onclick=()=>void changeLinked('POST');
$('#whatsapp-disconnect').onclick=()=>void changeLinked('DELETE');
$('#whatsapp-close').onclick=()=>$<Control>('#whatsapp-dialog').hide();
$('#whatsapp-dialog').addEventListener('sl-after-hide',event=>{if(event.target===$('#whatsapp-dialog')){++linkedVersion;clearTimeout(linkedPoll);$<HTMLImageElement>('#whatsapp-qr').removeAttribute('src');}});
for(const selector of ['#conversation','#agent-messages'])$(selector).addEventListener('click',event=>{
  const button=(event.target as Element).closest<Control>('.download-media');
  if(button)void downloadAttachment(button);
});
async function downloadAttachment(button:Control){
  if(button.loading)return;
  const status=button.parentElement!.querySelector<HTMLElement>('.download-status')!;
  button.loading=true;button.disabled=true;status.textContent='جارٍ استرجاع المرفق من واتساب…';
  try{
    const path=`${endpoint(button.dataset.chatJid!)}/messages/${encodeURIComponent(button.dataset.eventId!)}/download`;
    const response=await fetch(`/api${path}`,{method:'POST'});
    const data=await response.json() as {url:string;filename:string;code?:string};
    if(!response.ok){if(data.code==='not_connected')showLinked();throw new Error(downloadErrors[data.code||'']||'تعذر تنزيل المرفق. حاول مرة أخرى.');}
    const link=document.createElement('a');link.href=data.url;link.download=data.filename;document.body.append(link);link.click();link.remove();
    status.textContent='تم تجهيز المرفق وبدء التنزيل.';
  }catch(e){status.textContent=e instanceof Error&&Object.values(downloadErrors).includes(e.message)?e.message:'تعذر تنزيل المرفق. حاول مرة أخرى.';}
  finally{button.loading=false;button.disabled=false;}
}
type AgentAttachment = { jid:string; eventId:string; filename:string };
type AgentTurn = { role:'user'|'assistant'; content:string; attachments?:AgentAttachment[] };
type AgentSession = { id:string; title:string; messages:AgentTurn[]; contextJids:string[]; updatedAt:string };
const agentHistory:AgentTurn[]=[];
const contextNames=new Map<string,string>();
let sessions:AgentSession[]=[],activeSession:AgentSession|null=null,contextJids:string[]=[],view:'chat'|'agent'='agent';
let agentAbort:AbortController|null=null;
let savePending=false,unsaved=false,inspectorVersion=0;
const toolLabels:Record<string,string>={getDashboardSummary:'قراءة ملخص المكتب',searchConversations:'البحث في المحادثات',searchContacts:'البحث في جهات الاتصال وأرقام الهواتف',getGroupMembers:'قراءة بيانات أعضاء المجموعة',getConversation:'قراءة المحادثة',searchMessages:'البحث في الرسائل والمرفقات',downloadAttachment:'استرجاع المرفق من واتساب',updateConversation:'تحديث تفاصيل المحادثة',addNote:'إضافة ملاحظة',updateNote:'تعديل ملاحظة'};
function busyNavigation(){if(agentAbort||savePending){toast('أوقف الاستجابة قبل تغيير المحادثة.');return true;}if(unsaved){toast('احفظ الجلسة أولاً باستخدام إعادة حفظ الجلسة.');return true;}return false;}
function closeNavigation(){$('#navigation').classList.remove('navigation-open');$('#open-navigation').setAttribute('aria-expanded','false');}
$('#open-navigation').onclick=()=>{$('#navigation').classList.add('navigation-open');$('#open-navigation').setAttribute('aria-expanded','true');};
$('#close-navigation').onclick=closeNavigation;
function setView(){
  $('.topbar').hidden=view==='chat';
  $('#conversation').hidden=view!=='chat';$('#agent-thread').hidden=view!=='agent';
  $('#details-button').toggleAttribute('disabled',!contextJids.length);
  $('#page-title').textContent=view==='chat'?(selected?.chat.name||contextNames.get(contextJids[0]!)||'محادثة واتساب'):(activeSession?.title||'جلسة جديدة');
  renderSessions();
}
function appendAgentAttachment(article:HTMLElement,attachment:AgentAttachment){
  const wrapper=document.createElement('div');wrapper.className='agent-attachment';
  wrapper.innerHTML=`<sl-button class="download-media" size="small" data-event-id="${escape(attachment.eventId)}" data-chat-jid="${escape(attachment.jid)}" aria-label="تنزيل المرفق"><i slot="prefix" data-icon="download"></i><span dir="auto">${escape(attachment.filename)}</span></sl-button><small class="download-status" role="status" aria-live="polite"></small>`;
  article.append(wrapper);drawIcons();
}
function agentTurn(role:AgentTurn['role'],text:string,attachments:AgentAttachment[]=[]){
  const article=document.createElement('article');article.className=`agent-turn ${role}`;
  const label=document.createElement('strong');label.textContent=role==='user'?'أنت':'منفذ';
  const paragraph=document.createElement('p');paragraph.dir='auto';paragraph.textContent=text;
  article.append(label,paragraph);$('#agent-messages').append(article);for(const attachment of attachments)appendAgentAttachment(article,attachment);return article;
}
function renderAgentMessages(){
  $('#agent-messages').replaceChildren();
  if(!agentHistory.length)$('#agent-messages').innerHTML='<div class="agent-welcome"><img src="/assets/manfath-logo.png" alt="منفذ"><h2>كيف أساعدك في محادثاتك؟</h2><p>ابحث في سجل واتساب، لخّص طلبات العملاء، أو رتّب المتابعات.<br>اختر محادثة من القائمة، أو أضف أكثر من شخص باستخدام @.</p></div>';
  else for(const turn of agentHistory)agentTurn(turn.role,turn.content,turn.attachments);
}
function renderSessions(){
  $('#session-list').innerHTML=sessions.length?sessions.map(session=>`<div class="session-row ${view==='agent'&&activeSession?.id===session.id?'active':''}"><button data-session="${escape(session.id)}" aria-current="${activeSession?.id===session.id?'true':'false'}" dir="auto">${escape(session.title)}</button><button class="icon-button" data-delete-session="${escape(session.id)}" aria-label="حذف الجلسة ${escape(session.title)}">${icon('trash-2')}</button></div>`).join(''):'<p class="sidebar-empty">ستظهر جلساتك المحفوظة هنا.</p>';
  document.querySelectorAll<HTMLElement>('[data-session]').forEach(button=>button.onclick=()=>void openSession(button.dataset.session!));
  document.querySelectorAll<HTMLElement>('[data-delete-session]').forEach(button=>button.onclick=async()=>{if(busyNavigation())return;const id=button.dataset.deleteSession!;try{await api(`/sessions/${encodeURIComponent(id)}`,{method:'DELETE'});sessions=sessions.filter(s=>s.id!==id);if(activeSession?.id===id)await newSession();renderSessions();}catch(e){report(e);}});
  drawIcons();
}
async function saveSession(){
  if(savePending)return;
  savePending=true;
  try{
    const payload={title:activeSession?.title||agentHistory.find(m=>m.role==='user')?.content.slice(0,80)||'جلسة جديدة',messages:agentHistory,contextJids};
    const saved=await api<AgentSession>(activeSession?`/sessions/${encodeURIComponent(activeSession.id)}`:'/sessions',{method:activeSession?'PUT':'POST',body:JSON.stringify(payload)});
    activeSession=saved;sessions=[saved,...sessions.filter(s=>s.id!==saved.id)];unsaved=false;$('#retry-save').hidden=true;setView();
  }catch(e){unsaved=true;$('#retry-save').hidden=false;throw e;}finally{savePending=false;}
}
$('#retry-save').onclick=()=>{if(!agentAbort)void saveSession().then(()=>{$('#agent-error').hidden=true;toast('تم حفظ الجلسة');}).catch(report);};
async function newSession(){
  if(busyNavigation())return;
  ++detailVersion;view='agent';activeSession=null;selected=null;contextJids=[];agentHistory.length=0;
  $<Control>('#agent-input').value='';$('#agent-error').hidden=true;$('#agent-progress').textContent='';
  $<Control>('#crm-drawer').hide();hideMentions();renderAgentMessages();renderContexts();setView();renderList();closeNavigation();$<Control>('#agent-input').focus();
}
async function openSession(id:string){
  if(busyNavigation())return;
  const session=sessions.find(s=>s.id===id);if(!session)return;
  ++detailVersion;view='agent';selected=null;activeSession=session;contextJids=[...session.contextJids];agentHistory.splice(0,agentHistory.length,...session.messages.map(m=>({...m})));
  $('#agent-error').hidden=true;$('#agent-progress').textContent='';$<Control>('#agent-input').value='';$<Control>('#crm-drawer').hide();hideMentions();
  renderAgentMessages();renderContexts();setView();renderList();closeNavigation();
  const version=detailVersion;
  await Promise.all(contextJids.filter(jid=>!contextNames.has(jid)).map(async jid=>{try{const detail=await api<Detail>(endpoint(jid));if(version===detailVersion)contextNames.set(jid,detail.chat.name);}catch(e){if(version===detailVersion)report(e);}}));
  if(version===detailVersion){renderContexts();$('#agent-thread').scrollTop=$('#agent-thread').scrollHeight;}
}
function renderContexts(){
  $('#context-chips').innerHTML=contextJids.map(jid=>`<div class="context-chip"><button type="button" data-inspect-jid="${escape(jid)}" title="عرض تفاصيل المحادثة" dir="auto">${escape(contextNames.get(jid)||jid)}</button><button type="button" class="icon-button" data-remove-context="${escape(jid)}" aria-label="إزالة ${escape(contextNames.get(jid)||jid)}">${icon('x')}</button></div>`).join('');
  $('#agent-context').textContent=contextJids.length?`النطاق: ${contextJids.length} محادثة فقط`:'النطاق: كل محادثات واتساب';
  document.querySelectorAll<HTMLElement>('[data-inspect-jid]').forEach(button=>button.onclick=()=>void showInspector(button.dataset.inspectJid));
  document.querySelectorAll<HTMLElement>('[data-remove-context]').forEach(button=>button.onclick=()=>changeContexts(contextJids.filter(jid=>jid!==button.dataset.removeContext)));
  $('#details-button').toggleAttribute('disabled',!contextJids.length);drawIcons();
}
function changeContexts(jids:string[]){
  if(busyNavigation())return;
  if(agentHistory.length){activeSession=null;agentHistory.length=0;toast('بدأت جلسة جديدة بالنطاق المحدّث.');}
  ++detailVersion;contextJids=jids;view='agent';selected=null;$('#agent-error').hidden=true;$('#agent-progress').textContent='';$<Control>('#crm-drawer').hide();renderAgentMessages();renderContexts();setView();renderList();
}
async function showInspector(jid?:string){
  const target=jid||selected?.chat.jid||contextJids[0];
  if(!target)return;
  const version=++inspectorVersion,contextVersion=detailVersion;
  try{const detail=await api<Detail>(endpoint(target));if(version!==inspectorVersion||contextVersion!==detailVersion)return;selected=detail;contextNames.set(target,detail.chat.name);renderInspector();$<Control>('#crm-drawer').show();}catch(e){report(e);}
}
$('#details-button').onclick=()=>void showInspector();
$('#new-session').onclick=()=>void newSession();
let mentionVersion=0,mentionStart=-1,mentionEnd=-1,mentionCandidate:Chat|null=null;
let mentionTimer:ReturnType<typeof setTimeout>;
function hideMentions(){clearTimeout(mentionTimer);++mentionVersion;$('#mention-ghost').hidden=true;$('#mention-status').textContent='';mentionStart=-1;mentionEnd=-1;mentionCandidate=null;}
function currentMention(){
  const textarea=$<Control>('#agent-input').shadowRoot?.querySelector('textarea');
  return textarea&&mentionStart>=0&&textarea.selectionStart===mentionEnd&&textarea.selectionEnd===mentionEnd&&mentionEnd===textarea.value.length&&textarea.value[mentionStart]==='@';
}
function positionMention(){
  const textarea=$<Control>('#agent-input').shadowRoot?.querySelector('textarea'),ghost=$('#mention-ghost');
  ghost.hidden=true;if(!textarea||!mentionCandidate||mentionStart<0||document.activeElement?.id!=='agent-input')return;
  const mirror=$('#mention-mirror'),style=getComputedStyle(textarea),rect=textarea.getBoundingClientRect(),parent=ghost.parentElement!.getBoundingClientRect();
  for(const key of ['font','lineHeight','letterSpacing','padding','border','boxSizing','direction','textAlign','tabSize'] as const)mirror.style[key]=style[key];
  Object.assign(mirror.style,{width:`${rect.width}px`,left:`${rect.left-parent.left}px`,top:`${rect.top-parent.top}px`});
  mirror.textContent=textarea.value;
  const range=document.createRange();range.setStart(mirror.firstChild!,mentionEnd);range.collapse(true);
  const caret=range.getBoundingClientRect(),q=textarea.value.slice(mentionStart+1,mentionEnd),name=mentionCandidate.name;
  const suffix=name.toLocaleLowerCase().startsWith(q.toLocaleLowerCase())?name.slice(q.length):` · ${name}`;
  const firstLetter=(q||name).match(/\p{Letter}/u)?.[0]||'',rtl=/\p{Script=Arabic}/u.test(firstLetter),x=caret.left-parent.left-textarea.scrollLeft,y=caret.top-parent.top-textarea.scrollTop;
  if(y<rect.top-parent.top||y+caret.height>rect.bottom-parent.top)return;
  $('#mention-completion').textContent=suffix;
  Object.assign(ghost.style,{left:`${x}px`,top:`${y}px`,lineHeight:`${caret.height}px`,maxWidth:`${Math.max(0,rtl?x:parent.width-x)}px`,direction:rtl?'rtl':'ltr',transform:rtl?'translateX(-100%)':'none'});
  ghost.setAttribute('aria-label',name);ghost.hidden=false;
}
async function findMentions(q:string){
  if(agentAbort)return;
  const version=++mentionVersion;$('#mention-status').textContent='جارٍ البحث…';
  try{const result=await api<{chats:Chat[]}>(`/chats?${new URLSearchParams({q,limit:'20'})}`);if(version!==mentionVersion)return;
    const available=result.chats.filter(c=>!contextJids.includes(c.jid)&&(c.name.toLocaleLowerCase().includes(q.toLocaleLowerCase())||c.phone?.includes(q)));
    mentionCandidate=available.find(c=>c.name.toLocaleLowerCase().startsWith(q.toLocaleLowerCase()))||available[0]||null;
    if(mentionCandidate)contextNames.set(mentionCandidate.jid,mentionCandidate.name);
    $('#mention-status').textContent=mentionCandidate?`${mentionCandidate.name}. اضغط Tab أو Enter للإكمال، أو Escape للإلغاء.`:'لا توجد محادثات مطابقة.';positionMention();
  }catch(e){if(version===mentionVersion)$('#mention-status').textContent='تعذر البحث. اكتب @ للمحاولة مجدداً.';}
}
function updateMentions(){
  const textarea=$<Control>('#agent-input').shadowRoot?.querySelector('textarea');if(!textarea)return;
  textarea.dir='auto';
  const before=textarea.value.slice(0,textarea.selectionStart),match=/(?:^|\s)@([^@\n]{0,80})$/.exec(before);
  // ponytail: ghost completion is end-of-draft only; use rich text for mid-draft completion.
  if(!match||textarea.selectionStart!==textarea.value.length||textarea.selectionStart!==textarea.selectionEnd){hideMentions();return;}
  clearTimeout(mentionTimer);++mentionVersion;mentionStart=before.lastIndexOf('@');mentionEnd=textarea.selectionStart;
  mentionCandidate=null;$('#mention-ghost').hidden=true;$('#mention-status').textContent='جارٍ البحث…';
  mentionTimer=setTimeout(()=>void findMentions(match[1]!),120);
}
$('#agent-input').addEventListener('sl-input',updateMentions);
$('#agent-input').addEventListener('sl-focus',updateMentions);
$('#agent-input').addEventListener('click',updateMentions);
$('#agent-input').addEventListener('keyup',event=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes((event as KeyboardEvent).key))updateMentions();});
$('#agent-input').addEventListener('sl-blur',()=>{$('#mention-ghost').hidden=true;});
$('#agent-input').addEventListener('scroll',positionMention,true);
new ResizeObserver(positionMention).observe($('#agent-input'));
$('#mention-button').onclick=async()=>{
  if(busyNavigation())return;
  const input=$<Control>('#agent-input'),textarea=input.shadowRoot?.querySelector('textarea');if(!textarea)return;
  const start=textarea.selectionStart,end=textarea.selectionEnd,prefix=start&&!/\s/.test(input.value[start-1]!)?' @':'@';
  input.value=input.value.slice(0,start)+prefix+input.value.slice(end);input.focus();
  await input.updateComplete;
  textarea.setSelectionRange(start+prefix.length,start+prefix.length);updateMentions();
};
async function selectMention(jid:string){
  if(!currentMention()||$('#mention-ghost').hidden){hideMentions();return;}
  if(!jid||contextJids.includes(jid)||busyNavigation())return;
  if(contextJids.length>=20){toast('يمكن إضافة 20 محادثة كحد أقصى.');return;}
  const input=$<Control>('#agent-input'),caret=mentionStart;
  input.value=input.value.slice(0,mentionStart)+input.value.slice(mentionEnd);
  changeContexts([...contextJids,jid]);hideMentions();input.focus();
  await input.updateComplete;
  input.shadowRoot?.querySelector('textarea')?.setSelectionRange(caret,caret);
}
$('#mention-ghost').addEventListener('mousedown',event=>event.preventDefault());
$('#mention-ghost').onclick=()=>{if(mentionCandidate)void selectMention(mentionCandidate.jid);};
$('#agent-input').addEventListener('keydown',event=>{
  const e=event as KeyboardEvent;if(e.isComposing)return;
  if(mentionStart>=0&&!currentMention())hideMentions();
  if(mentionStart>=0){
    if(e.key==='Escape'){e.preventDefault();hideMentions();return;}
    if(e.key==='Tab'&&e.shiftKey){hideMentions();return;}
    if((e.key==='Enter'&&!e.shiftKey)||e.key==='Tab'){
      if((mentionCandidate&&!$('#mention-ghost').hidden)||e.key==='Enter'){e.preventDefault();if(mentionCandidate&&!$('#mention-ghost').hidden)void selectMention(mentionCandidate.jid);return;}
      hideMentions();
    }
  }
  if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$<HTMLFormElement>('#agent-form').requestSubmit();}
});
$('#agent-stop').onclick=()=>agentAbort?.abort();
$('#agent-form').onsubmit=async event=>{
  event.preventDefault();
  const input=$<Control>('#agent-input'),content=input.value.trim();
  if(!content||agentAbort||savePending||unsaved)return;
  if(mentionStart>=0){toast('اختر المحادثة المشار إليها، أو اضغط Escape لإلغاء الإشارة.');return;}
  if(agentHistory.length>196||agentHistory.reduce((n,m)=>n+m.content.length,0)+content.length>32000){toast('وصلت الجلسة إلى حدها. ابدأ جلسة جديدة للمتابعة.');return;}
  view='agent';if(!agentHistory.length)$('#agent-messages').replaceChildren();setView();
  agentAbort=new AbortController();
  $<Control>('#agent-send').loading=true;input.disabled=true;$<Control>('#mention-button').disabled=true;
  $('#agent-stop').hidden=false;$('#agent-error').hidden=true;$('#agent-progress').textContent='جارٍ التفكير…';
  agentHistory.push({role:'user',content});agentTurn('user',content);input.value='';
  const answer=agentTurn('assistant',''),paragraph=answer.querySelector('p')!,sources=document.createElement('div');
  sources.className='agent-sources';answer.append(sources);
   const seen=new Set<string>(),attachments:AgentAttachment[]=[];let reply='',completed=false,persisted=false;
  try{
    await saveSession();persisted=true;
    // Bound prompt history; the transcript remains visible until a new chat is started.
    const history=agentHistory.slice(-12).map(({role,content})=>({role,content}));
    while(history.length>1&&history.reduce((n,m)=>n+m.content.length,0)>44000)history.shift();
    const response=await fetch('/api/agent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:history,scope:'dashboard',contextJids}),signal:agentAbort.signal});
    if(!response.ok){const data=await response.json();throw new Error(data.error||'تعذر الاتصال بالمساعد.');}
    if(!response.body)throw new Error('لم تصل استجابة من المساعد.');
    const consume=(line:string)=>{
      if(!line.trim())return;
      const data=JSON.parse(line);
      if(data.type==='text'){if(reply.length+data.text.length>15000){agentAbort?.abort();throw new Error('وصلت الاستجابة إلى حد الطول. اطلب المتابعة في رسالة جديدة.');}const thread=$('#agent-thread'),atBottom=thread.scrollHeight-thread.scrollTop-thread.clientHeight<80;reply+=data.text;paragraph.textContent=reply;if(atBottom)thread.scrollTop=thread.scrollHeight;}
      if(data.type==='tool')$('#agent-progress').textContent=`${toolLabels[data.name]||'تنفيذ الطلب'}…`;
      if(data.type==='attachment'&&attachments.length<10&&!attachments.some(a=>a.jid===data.jid&&a.eventId===data.eventId)){
        const attachment={jid:data.jid,eventId:data.eventId,filename:data.filename};attachments.push(attachment);appendAgentAttachment(answer,attachment);
      }
      if(data.type==='source'&&!seen.has(data.jid)){
        seen.add(data.jid);const link=document.createElement('sl-button');link.setAttribute('size','small');link.setAttribute('variant','text');link.textContent=data.name;
        link.addEventListener('click',()=>{void openChat(data.jid);});sources.append(link);
      }
      if(data.type==='error')throw new Error('تعذر إكمال استجابة المساعد. تحقق من إعدادات النموذج وحاول مجدداً.');
      if(data.type==='done')completed=true;
    };
    const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
    try{while(true){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});let newline;while((newline=buffer.indexOf('\n'))>=0){consume(buffer.slice(0,newline));buffer=buffer.slice(newline+1);}}buffer+=decoder.decode();consume(buffer);}
    finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    if(!completed)throw new Error('انقطع الاتصال. قد تكون بعض التغييرات نُفّذت؛ راجع المحادثة قبل إعادة الطلب.');
    if(!reply)paragraph.textContent=attachments.length?'تم تجهيز المرفقات أدناه.':'انتهت الاستجابة دون ملخص نصي. راجع تفاصيل المحادثة للتحقق من التغييرات.';
    $('#agent-progress').textContent='تم';
  }catch(e){
    $('#agent-error').textContent=e instanceof DOMException&&e.name==='AbortError'?'تم إيقاف الاستجابة. قد تكون التغييرات السابقة نُفّذت؛ راجع المحادثة قبل إعادة الطلب.':e instanceof TypeError?'انقطع الاتصال بالمساعد. حاول مجدداً بعد التحقق من الاتصال. إذا طلبت تعديلاً، راجع المحادثة قبل إعادة الطلب.':e instanceof Error?e.message:'تعذر تنفيذ الطلب.';
    $('#agent-error').hidden=false;$('#agent-progress').textContent='';
    if(!reply)paragraph.textContent='لم تكتمل الاستجابة.';
  }finally{
    if(persisted){const result=reply||paragraph.textContent||'لم تكتمل الاستجابة.';agentHistory.push({role:'assistant',content:completed?result:`${result}\n\n[استجابة غير مكتملة؛ راجع التغييرات قبل إعادة الطلب.]`,...(attachments.length?{attachments}:{})});try{await saveSession();}catch(e){report(e);$('#agent-error').textContent='تعذر حفظ الجلسة. استخدم إعادة حفظ الجلسة قبل المتابعة.';$('#agent-error').hidden=false;}}
    else answer.remove();
    agentAbort=null;$<Control>('#agent-send').loading=false;input.disabled=false;$<Control>('#mention-button').disabled=false;$('#agent-stop').hidden=true;
    // Refresh even after a dropped stream: a tool may already have saved a change.
    await Promise.all([refreshStatus(),loadChats()]).catch(report);
    if(selected){const jid=selected.chat.jid;try{const detail=await api<Detail>(endpoint(jid));if(selected?.chat.jid===jid){selected=detail;renderInspector();}}catch(e){report(e);}}
  }
};
document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();$('#navigation').classList.add('navigation-open');$('#open-navigation').setAttribute('aria-expanded','true');$<Control>('#search').focus();}if(e.key==='Escape'){closeNavigation();hideMentions();}});
translateUi();
new MutationObserver(()=>translateUi()).observe(document.body,{childList:true,subtree:true});
renderAgentMessages();renderContexts();setView();
try{sessions=await api<AgentSession[]>('/sessions');renderSessions();}catch(e){report(e);$('#session-list').innerHTML='<p class="sidebar-empty">تعذر تحميل الجلسات. أعد تحميل الصفحة للمحاولة.</p>';}
try{await refreshStatus();await loadChats();}catch(e){report(e);$('#chat-list').innerHTML='<div class="empty"><h3>Can’t reach your local archive</h3><p>Check that the server is running, then reload this page.</p><sl-button id="reload">Reload</sl-button></div>';$('#reload').onclick=()=>location.reload();}
setInterval(()=>void refreshFromArchive().catch(report),10_000);
