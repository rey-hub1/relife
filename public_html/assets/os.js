import { remainingSeconds, nextMode } from './timer.mjs';
import { showToast } from './toast.js?v=toast-1';
import { mountDashboard, refreshDashboard } from './dashboard.js?v=tz-jakarta-1';
import { mountMobileNavigation } from './mobile-nav.js?v=films-1';
import { mountSpotlight, isSpotlightKey } from './spotlight.js?v=spotlight-1';
import { quickAsk } from './quick-ask.js?v=quickask-4';
import { mountDueAlerts } from './due-alerts.js?v=due-alerts-3';
import { mountLetterGlitch } from './letter-glitch.js';
import { mountPillNav } from './pill-nav.js?v=pill-nav-1';
await window.appStorageReady;
mountDashboard();
const $=id=>document.getElementById(id);
// Assistant is the last tab in the navbar; the brand link and the default route still open it.
{
  const navBar = document.querySelector('.os-nav nav');
  if (navBar) navBar.insertAdjacentHTML('beforeend', '<a href="#assistant"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.9 8.9 0 0 1-4-.9L3 21l1.9-4.6A8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5Z"/></svg> Assistant</a>');
  const brandCopy = document.querySelector('.brand');
  if (brandCopy) brandCopy.href = '#dashboard';
}
document.querySelector('nav a[href="#goals"]')?.insertAdjacentHTML('beforebegin','<a href="#calendar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18"/></svg> Calendar</a>');
addEventListener('message',event=>{
  if(event.origin===location.origin&&event.source===$('calendar').contentWindow&&event.data?.type==='calendar-open-payment'){
    const {occurrenceId,dueDate}=event.data;
    if(typeof occurrenceId!=='string'||typeof dueDate!=='string')return;
    const frame=$('finance'),url=new URL(frame.dataset.src,location.href);
    url.searchParams.set('payment',occurrenceId);url.searchParams.set('due',dueDate);
    showAppLoading('finance');frame.src=url.href;location.hash='#finance';return;
  }
  if(event.origin!==location.origin||event.source!==document.getElementById('calendar').contentWindow||event.data?.type!=='calendar-open-card')return;
  const {boardId,cardId}=event.data;
  if(typeof boardId!=='string'||typeof cardId!=='string')return;
  const frame=document.getElementById('kanban');
  const url=new URL(frame.dataset.src,location.href);
  url.searchParams.set('board',boardId);url.searchParams.set('card',cardId);
  showAppLoading('kanban');frame.src=url.href;location.hash='#kanban';
});
document.querySelector('nav a[href="#notes"]')?.insertAdjacentHTML('beforebegin','<a href="#films">◉ Films</a>');
document.querySelector('nav a[href="#notes"]')?.insertAdjacentHTML('beforebegin','<a href="#notepad"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16v16H4z"/><path d="M8 2v4m8-4v4M8 10h8m-8 4h8"/></svg> Notepad</a>');
let pillNav = null;
const navEl = document.querySelector('.os-nav nav');
if (navEl) {
  pillNav = mountPillNav(navEl, {
    theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
    size: 'md',
    itemStyle: 'pill',
    shadow: false
  });
}
mountMobileNavigation();
// Page changes requested by the assistant: open a LifeOS page, or switch to Focus and start a pomodoro.
const UI_PAGES=['dashboard','focus','finance','habittify','task','kanban','calendar','goals','films','notes','notepad','settings','assistant'];
const FOCUS_MODES=['focus','short','long'];
const INTERVAL_NAMES={focus:'Pomodoro 25 menit',short:'Istirahat pendek 5 menit',long:'Istirahat panjang 15 menit'};
const clock=seconds=>`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
function focusNotice(title,description){
  const status=$('status');if(status)status.textContent=description;
  showToast({title,description,duration:3500,closeButton:false});
}
function runUiAction(action){
  if(!action||typeof action!=='object')return;
  if(action.type==='open'){if(UI_PAGES.includes(action.page))location.hash='#'+action.page;return;}
  if(action.type==='focus'){
    location.hash='#focus';
    const mode=FOCUS_MODES.includes(action.mode)?action.mode:data.mode;
    const idle=!data.deadline;
    if(mode!==data.mode){
      // Switching intervals mid-session would ask to discard progress; leave that choice to the user.
      if(!idle||data.remaining!==data.lengths[data.mode]*60){focusNotice('Sesi masih berjalan','Jeda atau selesaikan sesi yang sedang berjalan dulu, lalu ganti mode.');return;}
      setMode(mode);
    }
    if(action.start===false){focusNotice('Siap',`${INTERVAL_NAMES[data.mode]} siap. Tekan Start kalau sudah mau mulai.`);return;}
    if(!data.deadline){
      $('start').click();
      focusNotice('Sesi dimulai',`${INTERVAL_NAMES[data.mode]} · ${clock(data.remaining)}`);
    }else{
      focusNotice('Sesi sudah berjalan',`Tersisa ${clock(remainingSeconds(data,Date.now()))}. Jeda dulu kalau mau mulai yang lain.`);
    }
  }
}
function runUiActions(actions){if(Array.isArray(actions))for(const action of actions)runUiAction(action);}
addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==$('assistant').contentWindow||event.data?.type!=='lifeos-ui')return;
  runUiAction(event.data.action);
});
// Command bar: type anywhere with Cmd/Ctrl+K. The message goes to the Assistant's Main
// conversation in the background; a toast shows the answer, and its button opens the tab.
{
  const openAssistant=()=>{location.hash='#assistant'};
  // An already-open Assistant tab re-reads its thread so the new exchange shows up.
  const refreshAssistant=()=>{if($('assistant').getAttribute('src'))$('assistant').contentWindow?.postMessage({type:'lifeos-assistant-refresh'},location.origin)};
  const spotlight=mountSpotlight({onSubmit:message=>quickAsk(message,{openAssistant,refreshAssistant,runActions:runUiActions})});
  const onKey=event=>{if(!isSpotlightKey(event))return;event.preventDefault();spotlight.open();};
  addEventListener('keydown',onKey);
  // Keys pressed inside an app never reach this document, so each frame forwards its own.
  for(const frame of document.querySelectorAll('iframe'))frame.addEventListener('load',()=>{try{frame.contentDocument.addEventListener('keydown',onKey)}catch{}});
}
// Open a due item in its app, reusing the deep links the Calendar sends.
function openDueItem(open){
  const frame=$(open?.page);if(!frame||!['kanban','goals','finance'].includes(open.page))return;
  const url=new URL(frame.dataset.src,location.href);
  if(open.page==='kanban'){url.searchParams.set('board',open.boardId);url.searchParams.set('card',open.cardId);}
  if(open.page==='goals')url.searchParams.set('goal',open.goalId);
  if(open.page==='finance'){url.searchParams.set('payment',open.occurrenceId);url.searchParams.set('due',open.dueDate);}
  showAppLoading(open.page);frame.src=url.href;location.hash='#'+open.page;
}
mountDueAlerts({esc:globalThis.lifeOsHtml.escapeHtml,openItem:openDueItem});
// Dashboard Finance goal cards reuse the existing goal detail route.
document.addEventListener('click', event => {
  const link = event.target.closest('#dashboard [data-money-goal]');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  openDueItem({page:'goals', goalId:link.dataset.moneyGoal});
});
// Several people can share one device, so always show whose workspace is open.
fetch('/credentials.php',{headers:{Accept:'application/json'},cache:'no-store',redirect:'error'}).then(response=>response.ok?response.json():null).then(account=>{
  if(typeof account?.username!=='string')return;
  const chip=document.createElement('a');
  chip.href='#settings';chip.className='account-chip';
  chip.textContent=Array.from(account.username).slice(0,2).join('').toUpperCase();
  chip.title=`Signed in as ${account.username}${account.role==='admin'?' (administrator)':''}`;
  chip.setAttribute('aria-label',`${chip.title}. Open account settings`);
  $('theme').before(chip);
}).catch(()=>{});
let data;try{data=JSON.parse(appStorage.getItem('edi_focus_v1'))}catch{}
data={history:[],lengths:{focus:25,short:5,long:15},mode:'focus',remaining:1500,deadline:null,round:0,...data};
let storageFailed=false;
// Adopt focus state saved by another tab or device so the timer and Overview agree.
addEventListener('app-storage-change',()=>{const raw=appStorage.getItem('edi_focus_v1');if(!raw||raw===JSON.stringify(data))return;let next;try{next=JSON.parse(raw)}catch{return}if(!next||typeof next!=='object')return;data={history:[],lengths:{focus:25,short:5,long:15},mode:'focus',remaining:1500,deadline:null,round:0,...next};render()});
function save(){try{appStorage.setItem('edi_focus_v1',JSON.stringify(data))}catch{if(!storageFailed){storageFailed=true;$('status').textContent='Unable to save focus data to the server.'}}}
let letterGlitch=null;
function applyTheme(theme){document.documentElement.dataset.theme=theme;letterGlitch?.setTheme(theme==='dark');pillNav?.setTheme(theme);try{for(const key of ['edi_os_theme','edifinance_theme','habittify_theme','edi_kanban_theme','edi_goals_theme','edi_notes_theme'])appStorage.setItem(key,theme)}catch{}for(const id of ['finance','task','kanban','calendar','goals','films','notes','notepad','settings']){const doc=$(id).contentDocument;if(doc)doc.documentElement.dataset.theme=theme}const sunIcon=document.querySelector('.sun-icon'),moonIcon=document.querySelector('.moon-icon');if(sunIcon&&moonIcon){sunIcon.style.display=theme==='dark'?'none':'block';moonIcon.style.display=theme==='dark'?'block':'none'}}
let theme='dark';try{theme=appStorage.getItem('edi_os_theme')||appStorage.getItem('edifinance_theme')||theme}catch{}applyTheme(theme);
$('theme').onclick=()=>applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');
for(const id of ['finance','task','kanban','calendar','goals','films','notes','notepad','settings'])$(id).addEventListener('load',()=>{const root=$(id).contentDocument.documentElement;root.dataset.theme=document.documentElement.dataset.theme;new MutationObserver(()=>{if(root.dataset.theme!==document.documentElement.dataset.theme)applyTheme(root.dataset.theme)}).observe(root,{attributes:true,attributeFilter:['data-theme']})});
// Loading overlay: covers the app area while an iframe fetches its page, and hides once that iframe reports load.
const appLoading=$('appLoading');
const LOADING_TIMEOUT_MS=20000;
let loadingTimer=null;
const APP_NAMES={assistant:'Assistant',dashboard:'Overview',focus:'Focus',finance:'Finance',task:'Task',kanban:'Kanban',calendar:'Calendar',goals:'Goals',films:'Films',notes:'Notes',notepad:'Notepad',settings:'Settings'};
function showAppLoading(id){
  if(!appLoading)return;
  appLoading.querySelector('.app-loading__text').textContent=`Memuat ${APP_NAMES[id]||'halaman'}…`;
  appLoading.dataset.for=id;
  appLoading.hidden=false;
  // Never leave the overlay stuck if a load event is lost.
  clearTimeout(loadingTimer);
  loadingTimer=setTimeout(()=>hideAppLoading(),LOADING_TIMEOUT_MS);
}
function hideAppLoading(id){
  if(!appLoading||appLoading.hidden)return;
  if(id!==undefined&&appLoading.dataset.for!==id)return;
  clearTimeout(loadingTimer);
  appLoading.hidden=true;
}
for(const frame of document.querySelectorAll('iframe[data-src]'))frame.addEventListener('load',()=>{if(frame.getAttribute('src'))hideAppLoading(frame.id)});
// Habits now live inside Goals: #habittify (old bookmarks, Overview links, the assistant) opens its Habit grid.
function route(){const hash=location.hash.slice(1),habitsAlias=hash==='habittify',page=habitsAlias?'goals':hash;const id=['assistant','dashboard','focus','finance','task','kanban','calendar','goals','films','notes','notepad','settings'].includes(page)?page:'dashboard';hideAppLoading();for(const key of ['assistant','dashboard','focus','finance','task','kanban','calendar','goals','films','notes','notepad','settings']){$(key).hidden=key!==id;if(key===id&&$(key).dataset.src&&!$(key).getAttribute('src')){const url=new URL($(key).dataset.src,location.href);if(key==='goals'&&habitsAlias)url.searchParams.set('view','habits');showAppLoading(key);$(key).src=url.href}}pillNav?.setActiveByHref('#'+id,true);document.title='ReLife · '+({dashboard:'Overview',assistant:'Assistant'}[id]||id[0].toUpperCase()+id.slice(1));if(id==='dashboard'){appStorage.sync();refreshDashboard()}if(id==='goals'){$('goals').contentWindow?.postMessage({type:'goals-refresh'},location.origin);$('goals').contentWindow?.postMessage({type:'goals-view',view:habitsAlias?'habits':'goals'},location.origin)}if(id==='finance')$('finance').contentWindow?.postMessage({type:'finance-refresh'},location.origin);if(id==='calendar')$('calendar').contentWindow?.postMessage({type:'calendar-refresh'},location.origin);if(id==='focus')letterGlitch?.wake();}
addEventListener('hashchange',route);route();
function render(){const seconds=remainingSeconds(data,Date.now());const label=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');$('clock').textContent=label;const timerText=data.deadline?label:'';$('navTimer')&&($('navTimer').textContent=timerText);document.querySelectorAll('.nav-timer').forEach(el=>el.textContent=timerText);$('start').textContent=data.deadline?'Pause':data.mode==='focus'?'Start focus':'Start break';$('cycle').textContent=`Session ${data.round%4+1} of 4`;document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===data.mode)));const total=(data.lengths[data.mode]||25)*60;const pct=Math.max(0,Math.min(100,((total-seconds)/total)*100));$('timerProgress')?.style.setProperty('--progress-scale',(pct/100).toFixed(3));document.querySelectorAll('.session-pip').forEach((p,i)=>{const cur=data.round%4;p.classList.toggle('is-done',i<cur);p.classList.toggle('is-current',i===cur);});}
function setMode(mode){data.mode=mode;data.deadline=null;data.remaining=data.lengths[mode]*60;save();render()}
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=async ()=>{if(b.dataset.mode===data.mode)return;if(data.deadline||data.remaining!==data.lengths[data.mode]*60){const confirmed=globalThis.appDialog?await globalThis.appDialog.confirm({title:'Switch interval?',message:'Switch intervals and discard progress on this interval?',confirmLabel:'Switch'}):confirm('Switch intervals and discard progress on this interval?');if(!confirmed)return}setMode(b.dataset.mode)});
$('start').onclick=()=>{if(typeof Notification!=='undefined'&&Notification.permission==='default'){Notification.requestPermission().catch(()=>{});}if(data.deadline){data.remaining=remainingSeconds(data,Date.now());data.deadline=null}else{data.deadline=Date.now()+data.remaining*1000}save();render()};
$('reset').onclick=async ()=>{const confirmed=globalThis.appDialog?await globalThis.appDialog.confirm({title:'Reset interval?',message:'Reset this interval?',confirmLabel:'Reset'}):confirm('Reset this interval?');if(confirmed)setMode(data.mode)};
function playTimerChime(){try{const AudioCtx=window.AudioContext||window.webkitAudioContext;if(!AudioCtx)return;const ctx=new AudioCtx();const now=ctx.currentTime;const osc=ctx.createOscillator();const gain=ctx.createGain();osc.type='sine';osc.frequency.setValueAtTime(587.33,now);osc.frequency.setValueAtTime(880,now+0.12);gain.gain.setValueAtTime(0,now);gain.gain.linearRampToValueAtTime(0.2,now+0.04);gain.gain.exponentialRampToValueAtTime(0.0001,now+0.85);osc.connect(gain);gain.connect(ctx.destination);osc.start(now);osc.stop(now+0.85);}catch{}}
// Advance the Pomodoro cycle without recording daily focus time.
function tick(){if(data.deadline&&remainingSeconds(data,Date.now())===0){const finished=data.mode;if(finished==='focus')data.round++;const next=nextMode(finished,data.round);setMode(next);const msg=finished==='focus'?'Session complete. Time for a break.':'Break complete. Ready for another session?';$('status').textContent=msg;playTimerChime();showToast({title:finished==='focus'?'Focus session complete! 🎉':'Break ended ☕',description:msg,tone:finished==='focus'?'default':'working',duration:8000,actionLabel:finished==='focus'?'Start break':'Start focus',onAction:()=>{$('start')?.click();}});if(typeof Notification!=='undefined'&&Notification.permission==='granted'){try{const note=new Notification(finished==='focus'?'Focus session complete! 🎉':'Break ended ☕',{body:msg,icon:'habittify/static/favicon.svg'});note.onclick=()=>{window.focus();note.close();};}catch{}}}render()}
setInterval(tick,500);document.addEventListener('visibilitychange',tick);tick();
const sceneEl=document.querySelector('.focus-scene');
letterGlitch = sceneEl ? mountLetterGlitch(sceneEl, {
  glitchColors: ['#d97716'],
  glitchAmount: 0.5,
  speed: 0.55,
  flow: 0.56,
  clickEffect: 'tear',
  spacing: 0.75,
  baseOpacity: 0.1,
  centerFade: 0.51,
  interactive: false,
  intro: false,
  fontFamily: "'Google Sans Code', ui-monospace, monospace",
  lightMode: document.documentElement.dataset.theme === 'light'
}) : null;
function updateScene(){
  if(!sceneEl)return;
  const now=new Date(),h=now.getHours()+now.getMinutes()/60;
  const tS=Math.min(Math.max((h-6)/12,0),1),eS=Math.sin(Math.PI*tS);
  const tM=((((h-18)%24)+24)%24)/12,eM=Math.sin(Math.PI*tM);
  let day=0,warm=0;
  if(h>=5&&h<8)day=(h-5)/3;
  else if(h>=8&&h<17)day=1;
  else if(h>=17&&h<20)day=(20-h)/3;
  if(h>=5&&h<8)warm=Math.sin(Math.PI*(h-5)/3);
  else if(h>=16&&h<19)warm=Math.sin(Math.PI*(h-16)/3);
  const night=1-day,clamp=v=>Math.max(0,Math.min(1,v)),s=sceneEl.style;
  s.setProperty('--day-blend',day.toFixed(3));
  s.setProperty('--warm-blend',warm.toFixed(3));
  s.setProperty('--star-op',night.toFixed(3));
  s.setProperty('--firefly-op',clamp((night-.35)/.5).toFixed(3));
  s.setProperty('--shade-op',(night*.5).toFixed(3));
  s.setProperty('--sun-x',(8+tS*84).toFixed(2)+'%');
  s.setProperty('--sun-y',(94-eS*70).toFixed(2)+'%');
  s.setProperty('--sun-op',clamp(eS*6).toFixed(3));
  s.setProperty('--moon-x',(8+tM*84).toFixed(2)+'%');
  s.setProperty('--moon-y',(94-eM*70).toFixed(2)+'%');
  s.setProperty('--moon-op',clamp(eM*6).toFixed(3));
}
sceneEl&&sceneEl.classList.add('scene-instant');
updateScene();
requestAnimationFrame(()=>requestAnimationFrame(()=>sceneEl&&sceneEl.classList.remove('scene-instant')));
setInterval(updateScene,30000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)updateScene()});
