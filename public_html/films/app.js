const $ = id => document.getElementById(id), key = 'edi_films_v1';
let films = [], revision = null, csrf = '', filter = 'all', editing = null, selected = null, ready = false, selectedResults = [], openVersion = 0;
let view = 'library';
const aspects = ['audio', 'visual', 'acting', 'story'];
const genreNames = {28:'Action',12:'Adventure',16:'Animation',35:'Comedy',80:'Crime',99:'Documentary',18:'Drama',10751:'Family',14:'Fantasy',36:'History',27:'Horror',10402:'Music',9648:'Mystery',10749:'Romance',878:'Science Fiction',10770:'TV Movie',53:'Thriller',10752:'War',37:'Western'};
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const imageUrl = (path, size) => typeof path === 'string' && /^\/[a-zA-Z0-9_-]+\.(jpg|png)$/.test(path) ? `https://image.tmdb.org/t/p/${size}${path}` : '';
const poster = f => imageUrl(f.poster, 'w342') ? `<img class="poster" loading="lazy" alt="" src="${escape(imageUrl(f.poster, 'w342'))}">` : '<div class="poster" aria-hidden="true">◌</div>';
const genres = f => (Array.isArray(f.genreIds) ? f.genreIds : []).map(id => genreNames[id]).filter(Boolean).join(' · ');
const release = f => /^\d{4}-\d{2}-\d{2}$/.test(f.releaseDate || '') ? new Date(f.releaseDate + 'T12:00:00Z').toLocaleDateString('id-ID', {day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}) : f.year || '';
const community = f => Number(f.voteCount) > 0 && Number.isFinite(Number(f.voteAverage)) ? `★ ${Number(f.voteAverage).toFixed(1)} / 10 TMDB` : '';
const starControls = [];
for (const select of document.querySelectorAll('.rating-select')) {
 select.add(new Option('Belum dinilai', ''));
 for (let i = 1; i <= 10; i++) select.add(new Option(`${i / 2} ★`, String(i / 2)));
 const wrap = document.createElement('div'); wrap.className = 'star-control';
 const group = document.createElement('div'); group.className = 'stars'; group.setAttribute('role', 'group'); group.setAttribute('aria-label', select.getAttribute('aria-label'));
 const buttons = [];
 const refresh = () => {
  const value = Number(select.value);
  buttons.forEach((button, i) => { button.classList.toggle('filled', i < value * 2); button.setAttribute('aria-pressed', String(i + 1 === value * 2)); });
  output.textContent = value ? `${value} / 5` : 'Belum dinilai';
 };
 for (let i = 1; i <= 10; i++) {
  const button = document.createElement('button'); button.type = 'button'; button.className = `star-half ${i % 2 ? 'left' : 'right'}`;
  button.setAttribute('aria-label', `${i / 2} dari 5 bintang`); button.title = `${i / 2} bintang`;
  const star = document.createElement('span'); star.textContent = '★'; star.setAttribute('aria-hidden', 'true'); button.append(star);
  button.addEventListener('click', () => { select.value = String(i / 2); refresh(); }); buttons.push(button); group.append(button);
 }
 const output = document.createElement('span'); output.className = 'star-value'; output.setAttribute('aria-live','polite');
 const clear = document.createElement('button'); clear.type = 'button'; clear.className = 'star-clear'; clear.textContent = 'Hapus'; clear.setAttribute('aria-label', `Hapus ${select.getAttribute('aria-label')}`); clear.addEventListener('click', () => { select.value = ''; refresh(); });
 wrap.append(group,output,clear); select.hidden = true; select.after(wrap); starControls.push(refresh); refresh();
}
$('averageRating').onclick = () => {
 const form = $('editForm');
 const values = aspects.map(name => Number(form.elements[name].value)).filter(value => Number.isFinite(value) && value > 0 && value <= 5);
 if (!values.length) { $('averageStatus').textContent = 'Beri nilai minimal satu aspek terlebih dahulu.'; return; }
 const average = values.reduce((sum, value) => sum + value, 0) / values.length;
 const rounded = Math.round(average * 2) / 2;
 form.elements.rating.value = String(rounded);
 starControls.forEach(refresh => refresh());
 $('averageStatus').textContent = `Rata-rata ${average.toFixed(2)} dari ${values.length} aspek, dibulatkan menjadi ${rounded} bintang.`;
};
function render() {
 const watched = films.filter(f => f.status === 'watched'), ratings = watched.filter(f => Number(f.rating)>0);
 $('watchedCount').textContent = watched.length; $('watchCount').textContent = films.filter(f => f.status === 'watchlist').length;
 $('ratingCount').textContent = ratings.length ? (ratings.reduce((n,f) => n + Number(f.rating),0)/ratings.length).toFixed(1) + ' / 5' : '—';
 const list = films.filter(f => filter === 'all' || f.status === filter);
 $('library').innerHTML = list.length ? list.map(f => `<article class="card"><button type="button" class="film-card" data-edit="${escape(f.key)}" aria-label="Lihat ${escape(f.title)}">${poster(f)}<span class="film-title">${escape(f.title)}</span><span class="film-caption">${escape(f.year || 'Tahun tidak diketahui')} · ${f.status === 'watched' ? 'Ditonton' : 'Watchlist'}${f.status === 'watched' && f.rating ? ' · ★ ' + escape(f.rating) : ''}</span></button></article>`).join('') : '<p class="empty">Belum ada film di sini. Cari film atau tambahkan secara manual.</p>';
}
async function load(){try{const r=await fetch('/state.php',{cache:'no-store'});if(!r.ok)throw Error('Gagal memuat koleksi.');const data=await r.json();csrf=data.csrf;revision=data.revisions?.[key]??null;films=data.data?.[key]?JSON.parse(data.data[key]):[];if(!Array.isArray(films))throw Error('Format koleksi tidak valid.');ready=true;render()}catch(e){$('searchStatus').textContent=e.message}}
function setView(next) {
 view = next;
 $('libraryView').hidden = next !== 'library'; $('searchView').hidden = next !== 'search';
 document.querySelectorAll('[data-view]').forEach(button => { const active = button.dataset.view === next; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
 if (next === 'search') $('query').focus();
}
document.querySelector('.view-switch').onclick = e => { const b=e.target.closest('[data-view]'); if(b) setView(b.dataset.view); };
function showMetadata(f) {
 $('heroTitle').textContent = f?.title || 'Film baru';
 $('heroMeta').textContent = [release(f || {}), genres(f || {}), community(f || {})].filter(Boolean).join('  •  ');
 $('heroSynopsis').textContent = f?.overview || '';
 const backdrop = imageUrl(f?.backdrop, 'w780');
 $('filmHero').style.backgroundImage = backdrop ? `linear-gradient(90deg,rgba(24,28,25,.94),rgba(24,28,25,.38)), url("${backdrop}")` : '';
}
function showDetails(f) {
 const labels = {audio:'Audio / musik',visual:'Visual',acting:'Akting',story:'Cerita'};
 const details = aspects.filter(k => f?.status === 'watched' && f?.ratings?.[k]).map(k => `<span>${labels[k]} <b>★ ${escape(f.ratings[k])}</b></span>`).join('');
 $('personalDetails').innerHTML = f?.key ? `<span class="eyebrow">CATATAN PRIBADI</span><h3>${f.status === 'watched' ? 'Sudah ditonton' : 'Di watchlist'}${f.status === 'watched' && f.rating ? ' · ★ ' + escape(f.rating) + ' / 5' : ''}</h3>${f.status === 'watched' && f.date ? `<p>Ditonton ${escape(f.date)}</p>` : ''}${details ? `<div class="detail-ratings">${details}</div>` : ''}<p class="detail-review">${f.review ? escape(f.review).replace(/\n/g,'<br>') : 'Belum ada ulasan.'}</p>` : '<p class="detail-intro">Simpan film ini ke koleksi, lalu tambahkan rating dan ulasanmu.</p>';
 $('editFilm').textContent = f?.key ? 'Edit catatan' : 'Tambah ke koleksi';
}
function setEditing(isEditing) { $('detailView').hidden = isEditing; $('editView').hidden = !isEditing; }
$('editFilm').onclick = () => { setEditing(true); $('editor').scrollTop = 0; };
function syncWatchStatus() {
 const watched = $('editForm').elements.status.value === 'watched';
 $('ratingSection').hidden = !watched;
 $('watchedDate').hidden = !watched;
}
$('editForm').elements.status.addEventListener('change', syncWatchStatus);
$('todayButton').onclick = () => {
 const now = new Date();
 $('editForm').elements.date.value = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
};
function open(f=null){
 if(!ready){$('searchStatus').textContent='Koleksi belum berhasil dimuat.';return}
 const version = ++openVersion; editing=f?.key||null; selected=f ? {...f} : null;
 const form=$('editForm');form.reset(); form.elements.status.value='watched';
 for(const k of ['title','year','status','rating','date','review']) if(f?.[k]) form.elements[k].value=f[k];
 for(const aspect of aspects) form.elements[aspect].value=f?.ratings?.[aspect] || '';
 starControls.forEach(refresh => refresh()); syncWatchStatus();
 const catalog=!!f?.tmdbId; $('manualFields').hidden=catalog; $('catalogHint').hidden=!catalog;
 form.elements.title.required=!catalog; $('delete').hidden=!editing;
 $('formTitle').textContent=editing?'CATATAN FILM':'TAMBAH KE KOLEKSI'; $('saveStatus').textContent=''; $('averageStatus').textContent=''; showMetadata(f); showDetails(f); setEditing(!f); $('editor').showModal();
 if(catalog && (!f.releaseDate || !Array.isArray(f.genreIds) || !f.backdrop || f.voteCount == null)) {
  fetch('/films.php?id='+encodeURIComponent(f.tmdbId)).then(async r=>{if(!r.ok)throw Error();return r.json()}).then(data=>{
   if(version!==openVersion || !$('editor').open || data.film?.id!==f.tmdbId)return;
   const {id,...metadata}=data.film; selected={...selected,...metadata,tmdbId:id}; showMetadata(selected);
  }).catch(()=>{});
 }
}
$('manual').onclick=()=>open(); $('close').onclick=()=>$('editor').close();
$('library').onclick=e=>{const b=e.target.closest('[data-edit]');if(b)open(films.find(f=>f.key===b.dataset.edit))};
document.querySelector('.tabs').onclick=e=>{const b=e.target.closest('[data-filter]');if(!b)return;filter=b.dataset.filter;document.querySelectorAll('.tabs button').forEach(x=>x.classList.toggle('active',x===b));render()};
$('search').onsubmit=async e=>{e.preventDefault();$('searchStatus').textContent='Mencari…';$('results').innerHTML='';try{const r=await fetch('/films.php?q='+encodeURIComponent($('query').value.trim()));const d=await r.json();if(!r.ok)throw Error(d.error||'Pencarian gagal.');selectedResults=d.results;$('searchStatus').textContent=d.results.length?`${d.results.length} hasil ditemukan`:'Tidak ada hasil ditemukan.';$('results').innerHTML=d.results.map((f,i)=>`<article class="card"><button type="button" class="film-card" data-result="${i}" aria-label="Lihat ${escape(f.title)}">${poster(f)}<span class="film-title">${escape(f.title)}</span><span class="film-caption">${escape([f.year,community(f)].filter(Boolean).join(' · '))}</span></button></article>`).join('')}catch(err){$('searchStatus').textContent=err.message}};
$('results').onclick=e=>{const b=e.target.closest('[data-result]');if(!b)return;const f=selectedResults[Number(b.dataset.result)];const existing=films.find(x=>x.tmdbId===f.id);open(existing?{...existing,...f,key:existing.key,tmdbId:f.id}:{...f,tmdbId:f.id})};
async function save(next){$('save').disabled=true;$('saveStatus').textContent='Menyimpan…';try{const r=await fetch('/state.php',{method:'PUT',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({key,value:JSON.stringify(next),revision})});const d=await r.json();if(!r.ok)throw Error(r.status===409?'Koleksi berubah di tempat lain. Muat ulang halaman sebelum mencoba lagi.':d.error||'Gagal menyimpan.');revision=d.revision;films=next;render();$('editor').close()}catch(e){$('saveStatus').textContent=e.message}finally{$('save').disabled=false}}
$('editForm').onsubmit=e=>{e.preventDefault();const d=new FormData(e.currentTarget),catalog=!!selected?.tmdbId;const item={...selected,key:editing||crypto.randomUUID(),tmdbId:selected?.tmdbId||null,poster:selected?.poster||null,title:catalog?selected.title:String(d.get('title')).trim(),year:catalog?selected.year:d.get('year'),status:d.get('status'),rating:d.get('status') === 'watched' ? d.get('rating') : (selected?.rating || ''),ratings:d.get('status') === 'watched' ? {...selected?.ratings,...Object.fromEntries(aspects.map(k=>[k,d.get(k)]))} : (selected?.ratings || {}),date:d.get('status') === 'watched' ? d.get('date') : (selected?.date || ''),review:d.get('review')};if(!item.title)return;save(editing?films.map(f=>f.key===editing?item:f):[item,...films])};
$('delete').onclick=()=>{if(editing&&confirm('Hapus film ini dari koleksi?'))save(films.filter(f=>f.key!==editing))};load();
