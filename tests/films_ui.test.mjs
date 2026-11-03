import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

test('film views and modal preserve personal notes when editing', async () => {
  const ids = ['libraryView','searchView','query','library','results','search','searchStatus','watchedCount','watchCount','ratingCount','heroTitle','heroMeta','heroSynopsis','filmHero','personalDetails','editFilm','detailView','editView','editForm','manualFields','catalogHint','delete','formTitle','saveStatus','editor','manual','close','save','averageRating','averageStatus','ratingSection','watchedDate','todayButton'];
  const el = Object.fromEntries(ids.map(id => [id, {id, hidden:false, textContent:'', innerHTML:'', style:{}, value:'', classList:{toggle(){}}, focus(){}, setAttribute(){}}]));
  const fields = Object.fromEntries(['title','year','status','rating','date','review','audio','visual','acting','story'].map(k => [k,{value:'',required:false,addEventListener(name,fn){this[name]=fn}}]));
  el.editForm.elements = fields; el.editForm.reset = () => Object.values(fields).forEach(f => f.value='');
  el.editor.showModal = () => {el.editor.open=true}; el.editor.close=()=>{el.editor.open=false};
  const switches = ['library','search'].map(view=>({dataset:{view},classList:{toggle(){}},setAttribute(){}}));
  const switcher = {}, tabs = {};
  function element() { return {children:[],classList:{toggle(){}},setAttribute(){},append(...items){this.children.push(...items)},addEventListener(name,fn){this[name]=fn}}; }
  const selects = ['rating','audio','visual','acting','story'].map(name => Object.assign(fields[name], { add(){}, getAttribute(){return name}, after(node){this.control=node} }));
  const document = { getElementById:id=>el[id], createElement:element, querySelector:s=>s==='.view-switch'?switcher:tabs, querySelectorAll:s=>s==='[data-view]'?switches:s==='.rating-select'?selects:[] };
  const original={key:'saved-1',tmdbId:7,title:'My Film',year:'2024',releaseDate:'2024-01-02',genreIds:[18],backdrop:'/test.jpg',voteCount:5,voteAverage:8,status:'watched',rating:'4',ratings:{audio:'3.5',visual:'5',direction:'1'},review:'My review'};
  let saved;
  const fetch = async (url, options) => url==='/state.php' && options?.method==='PUT' ? (saved=JSON.parse(options.body),{ok:true,json:async()=>({revision:'new'})}) : url==='/state.php' ? {ok:true,json:async()=>({csrf:'csrf',data:{edi_films_v1:JSON.stringify([original])},revisions:{edi_films_v1:'rev'}})} : {ok:true,json:async()=>({results:[{id:7,title:'My Film',year:'2024',genreIds:[18]}]})};
  const FormData = class { constructor(){ } get(k){return fields[k].value} };
  const context=vm.createContext({document,fetch,FormData,Option:class{},crypto:{randomUUID:()=> 'new'},confirm:()=>true,console,Date});
  vm.runInContext(await readFile(new URL('../public_html/films/app.js',import.meta.url),'utf8'),context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(el.library.innerHTML,/data-edit="saved-1"/);
  switcher.onclick({target:{closest:()=>switches[1]}}); assert.equal(el.libraryView.hidden,true); assert.equal(el.searchView.hidden,false);
  switcher.onclick({target:{closest:()=>switches[0]}}); assert.equal(el.libraryView.hidden,false); assert.equal(el.searchView.hidden,true);
  el.library.onclick({target:{closest:()=>({dataset:{edit:'saved-1'}})}});
  assert.equal(el.editor.open,true); assert.equal(fields.status.value,'watched'); assert.equal(el.ratingSection.hidden,false); assert.equal(el.detailView.hidden,false); assert.equal(el.editView.hidden,true); assert.match(el.personalDetails.innerHTML,/My review/);
  el.editFilm.onclick(); assert.equal(el.editView.hidden,false); fields.status.value='watchlist'; fields.status.change(); assert.equal(el.ratingSection.hidden,true); assert.equal(el.watchedDate.hidden,true); fields.status.value='watched'; fields.status.change(); assert.equal(el.ratingSection.hidden,false); el.todayButton.onclick(); const today=new Date(); assert.equal(fields.date.value,[today.getFullYear(),String(today.getMonth()+1).padStart(2,'0'),String(today.getDate()).padStart(2,'0')].join('-'));  assert.equal(fields.audio.value,'3.5'); fields.visual.control.children[0].children[7].click(); assert.equal(fields.visual.value,'4'); el.averageRating.onclick(); assert.equal(fields.rating.value,'4'); assert.match(el.averageStatus.textContent,/3.75 dari 2 aspek/);
  el.editForm.onsubmit({preventDefault(){},currentTarget:el.editForm}); await new Promise(resolve=>setImmediate(resolve));
  const item=JSON.parse(saved.value)[0]; assert.equal(item.title,'My Film');assert.equal(item.ratings.audio,'3.5');assert.equal(item.ratings.direction,'1');assert.equal(item.ratings.visual,'4');assert.equal(item.review,'My review');assert.equal(item.rating,'4');assert.equal(saved.revision,'rev');
  el.library.onclick({target:{closest:()=>({dataset:{edit:'saved-1'}})}});
  el.editFilm.onclick(); fields.rating.value='1'; fields.audio.value='1'; fields.status.value='watchlist'; fields.status.change();
  el.editForm.onsubmit({preventDefault(){},currentTarget:el.editForm}); await new Promise(resolve=>setImmediate(resolve));
  const watchlisted=JSON.parse(saved.value)[0]; assert.equal(watchlisted.status,'watchlist'); assert.equal(watchlisted.rating,'4'); assert.equal(watchlisted.ratings.audio,'3.5');
  for (const aspect of ['audio','visual','acting','story']) fields[aspect].value='';
  fields.audio.value='0'; fields.rating.value='3'; el.averageRating.onclick();
  assert.equal(fields.rating.value,'3'); assert.match(el.averageStatus.textContent,/minimal satu aspek/);
});
