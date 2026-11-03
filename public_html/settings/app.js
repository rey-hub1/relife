(() => {
  const $ = id => document.getElementById(id);
  let csrf = '', currentUserId = null, isAdmin = false, editingUser = null, savingUser = false;
  const roleName = role => role === 'admin' ? 'Administrator' : 'Member';
  const joined = value => { const date = new Date(String(value).replace(' ', 'T')); return Number.isNaN(date.getTime()) ? '' : `Joined ${date.toLocaleDateString(undefined, {year:'numeric', month:'short', day:'numeric'})}`; };
  const pill = (text, kind) => { const node = document.createElement('span'); node.className = `pill ${kind}`; node.textContent = text; return node; };
  const status = (id, text, kind = '') => { $(id).textContent = text; $(id).className = `status ${kind}`; };
  async function request(url, body) {
    const response = await fetch(url, {method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', headers: {Accept:'application/json', ...(body ? {'Content-Type':'application/json','X-CSRF-Token':csrf} : {})}, ...(body ? {body:JSON.stringify(body)} : {})});
    let data;
    try { data = await response.json(); } catch { throw new Error('The server could not complete this request. Reload and try again.'); }
    if (!response.ok) throw new Error(data.error || 'Could not complete the request.');
    return data;
  }
  const initials = name => Array.from(name || '?').slice(0,2).join('').toUpperCase();
  function setAccount(name) {
    $('accountName').textContent = name;
    $('accountAvatar').textContent = initials(name);
    $('accountAvatar').className = 'avatar';
    $('username').value = name;
  }
  async function loadAccount() {
    try {
      const data = await request('/credentials.php');
      csrf = data.csrf; currentUserId = data.user_id; setAccount(data.username); loadAssistant(); loadTmdb();
      isAdmin = data.role === 'admin';
      $('accountRole').textContent = `${roleName(data.role)}, private workspace`;
      // Only administrators can manage accounts; members never see the section.
      $('peopleNav').hidden = !isAdmin;
      $('save').disabled = false; $('signOut').disabled = false;
      route();
      if (isAdmin) await loadUsers();
    } catch (error) { $('accountName').textContent = 'Account unavailable'; status('message',error.message,'error'); }
  }
  function openUser(user = null) {
    editingUser = user;
    $('userForm').reset(); status('userFormMessage','');
    $('userDialogTitle').textContent = user ? 'Manage account' : 'Add account';
    $('userDialogHint').textContent = user ? 'Leave the password blank to keep it. Deactivation preserves this user’s data.' : 'A new account starts with an empty private workspace.';
    $('userUsername').value = user?.username || '';
    $('userPassword').required = !user; $('userConfirmPassword').required = !user;
    $('activeUserLabel').hidden = !user; $('userActive').checked = user?.active ?? true;
    $('saveUser').textContent = user ? 'Save account' : 'Create account';
    $('userDialog').showModal(); $('userUsername').focus();
  }
  async function loadUsers() {
    $('addUser').disabled = true; $('retryUsers').hidden = true; status('usersMessage','');
    try {
      const data = await request('/users.php');
      csrf = data.csrf; currentUserId = data.current_user_id;
      $('usersList').replaceChildren(); $('accountCount').textContent = String(data.users.length);
      for (const user of data.users) {
        const row = document.createElement('div'); row.className = `user-row${user.active ? '' : ' inactive'}`;
        const avatar = document.createElement('span'); avatar.className='avatar'; avatar.setAttribute('aria-hidden','true'); avatar.textContent=initials(user.username);
        const info = document.createElement('div'); info.className='user-info';
        const name = document.createElement('div'); name.className='user-name'; name.textContent=user.username;
        if (user.id === currentUserId) name.append(pill('You','you'));
        const meta = document.createElement('div'); meta.className='user-meta';
        meta.append(pill(roleName(user.role), user.role === 'admin' ? 'admin' : 'member'), pill(user.active ? 'Active' : 'Inactive', user.active ? 'active' : 'inactive'));
        const since = joined(user.created_at);
        if (since) { const date = document.createElement('span'); date.className='user-joined'; date.textContent=since; meta.append(date); }
        info.append(name,meta); row.append(avatar,info);
        if (user.id !== currentUserId) {
          const edit = document.createElement('button'); edit.type='button'; edit.className='secondary'; edit.textContent='Manage'; edit.setAttribute('aria-label',`Manage ${user.username}`); edit.addEventListener('click',()=>openUser(user)); row.append(edit);
        }
        $('usersList').append(row);
      }
      $('addUser').disabled = false;
    } catch (error) { status('usersMessage',error.message,'error'); $('retryUsers').hidden=false; }
  }
  $('addUser').addEventListener('click',()=>openUser()); $('retryUsers').addEventListener('click',loadUsers);
  for (const id of ['closeUserDialog','cancelUserDialog']) $(id).addEventListener('click',()=>{ if (!savingUser) $('userDialog').close(); });
  $('userDialog').addEventListener('cancel',event=>{ if (savingUser) event.preventDefault(); });
  $('userDialog').addEventListener('close',()=>{ $('userForm').reset(); editingUser=null; });
  $('userForm').addEventListener('submit',async event=>{
    event.preventDefault(); if (savingUser || !$('userForm').reportValidity()) return;
    const body = {action:editingUser?'update':'create', id:editingUser?.id, username:$('userUsername').value.trim(), password:$('userPassword').value, confirm_password:$('userConfirmPassword').value, current_password:$('adminPassword').value, active:$('userActive').checked, role:'admin'};
    savingUser=true; $('saveUser').disabled=true; status('userFormMessage','Saving…');
    try { await request('/users.php',body); $('userDialog').close(); await loadUsers(); status('usersMessage',body.action==='create'?'Account created. They can sign in with their own password.':'Account updated.','success'); }
    catch (error) { status('userFormMessage',error.message,'error'); }
    finally { savingUser=false; $('saveUser').disabled=false; $('adminPassword').value=''; }
  });
  $('credentialsForm').addEventListener('submit',async event=>{
    event.preventDefault(); if (!$('credentialsForm').reportValidity()) return;
    $('save').disabled=true; status('message','Saving…');
    try {
      const data=await request('/credentials.php',{new_username:$('username').value.trim(),new_password:$('newPassword').value,confirm_password:$('confirmPassword').value,current_password:$('currentPassword').value});
      csrf=data.csrf; setAccount(data.username);
      for (const id of ['newPassword','confirmPassword','currentPassword']) $(id).value='';
      if (isAdmin) await loadUsers(); status('message','Account updated. Your other sessions will need to sign in again.','success');
    } catch (error) { status('message',error.message,'error'); }
    finally { $('save').disabled=false; }
  });
  $('signOut').addEventListener('click',async()=>{
    $('signOut').disabled=true; status('signOutMessage','Signing out…');
    try { const data=await request('/logout.php',{}); if (!data.ok) throw new Error('Could not sign out.'); window.top.location.href='/login.php'; }
    catch (error) { status('signOutMessage',error.message,'error'); $('signOut').disabled=false; }
  });
  const themeButtons=[...document.querySelectorAll('[data-theme-choice]')];
  const updateThemeButtons=()=>themeButtons.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.themeChoice===document.documentElement.dataset.theme)));
  for (const currency of lifeOsCurrency.list) $('currency').append(new Option(`${currency.name} (${currency.unit})`,currency.code));
  window.appStorageReady.then(()=>{
    document.documentElement.dataset.theme=appStorage.getItem('edi_os_theme') || 'dark'; updateThemeButtons();
    $('currency').value=lifeOsCurrency.current().code; $('currency').disabled=false; themeButtons.forEach(button=>button.disabled=false);
    $('calendar').value=appStorage.getItem('edi_calendar_v1')==='jalali'?'jalali':'gregorian'; $('calendar').disabled=false;
  }).catch(()=>status('preferenceMessage','Unable to load preferences. Reload to try again.','error'));
  const weatherKey = 'edi_weather_location_v1';
  function showSavedWeather() {
    let location;
    try { location = JSON.parse(appStorage.getItem(weatherKey)); } catch {}
    $('weatherSavedLocation').textContent = location?.name ? `Current location: ${location.name}` : 'Using the server’s default location';
  }
  window.appStorageReady.then(() => { showSavedWeather(); $('weatherSearch').disabled = false; }).catch(() => status('weatherMessage', 'Unable to load weather preferences. Reload to try again.', 'error'));
  let weatherBusy = false;
  $('weatherForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (weatherBusy || !$('weatherForm').reportValidity()) return;
    weatherBusy = true; $('weatherSearch').disabled = true; $('weatherCity').disabled = true;
    $('weatherResults').replaceChildren(); status('weatherMessage', 'Finding cities…');
    try {
      const data = await request(`/weather.php?search=${encodeURIComponent($('weatherCity').value.trim())}`);
      status('weatherMessage', data.results.length ? 'Choose your location below.' : 'No cities found. Try a nearby city or add the country name.');
      for (const location of data.results) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'weather-result';
        const name = document.createElement('strong'); name.textContent = location.name;
        const detail = document.createElement('small'); detail.textContent = `${location.timezone}, ${location.latitude.toFixed(2)}, ${location.longitude.toFixed(2)}`;
        button.append(name, detail);
        button.addEventListener('click', async () => {
          if (weatherBusy) return;
          weatherBusy = true; $('weatherSearch').disabled = true;
          const buttons = [...$('weatherResults').querySelectorAll('button')]; buttons.forEach(item => item.disabled = true);
          status('weatherMessage', 'Saving location…');
          try {
            appStorage.setItem(weatherKey, JSON.stringify(location)); await appStorage.flush();
            showSavedWeather(); $('weatherResults').replaceChildren();
            window.parent.postMessage({type: 'weather-location-saved'}, window.location.origin);
            status('weatherMessage', 'Location saved. Your dashboard weather has been updated.', 'success');
          } catch (error) { status('weatherMessage', error.message, 'error'); }
          finally { weatherBusy = false; $('weatherSearch').disabled = false; buttons.forEach(item => item.disabled = false); }
        });
        $('weatherResults').append(button);
      }
    } catch (error) { status('weatherMessage', error.message, 'error'); }
    finally { weatherBusy = false; $('weatherSearch').disabled = false; $('weatherCity').disabled = false; }
  });
  $('currency').addEventListener('change',async()=>{
    $('currency').disabled=true;
    try { appStorage.setItem(lifeOsCurrency.KEY,$('currency').value); await appStorage.flush(); status('preferenceMessage','Display currency saved.','success'); }
    catch (error) { status('preferenceMessage',error.message,'error'); }
    finally { $('currency').disabled=false; }
  });
  $('calendar').addEventListener('change',async()=>{
    $('calendar').disabled=true;
    try { appStorage.setItem('edi_calendar_v1',$('calendar').value); await appStorage.flush(); status('preferenceMessage','Calendar saved.','success'); }
    catch (error) { status('preferenceMessage',error.message,'error'); }
    finally { $('calendar').disabled=false; }
  });
  themeButtons.forEach(button=>button.addEventListener('click',async()=>{
    themeButtons.forEach(item=>item.disabled=true);
    try {
      const theme=button.dataset.themeChoice;
      for (const key of ['edi_os_theme','edifinance_theme','habittify_theme','edi_kanban_theme','edi_goals_theme','edi_notes_theme']) appStorage.setItem(key,theme);
      document.documentElement.dataset.theme=theme; updateThemeButtons(); await appStorage.flush(); status('preferenceMessage','Appearance saved.','success');
    } catch (error) { status('preferenceMessage',error.message,'error'); }
    finally { themeButtons.forEach(item=>item.disabled=false); }
  }));
  new MutationObserver(updateThemeButtons).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  // One panel at a time, picked by the URL hash: #preferences, #assistant (with its own
  // tabs: #assistant-model, -behaviour, -connections, -tools), #account and #people.
  const panels=[...document.querySelectorAll('[data-panel]')], panes=[...document.querySelectorAll('[data-pane]')];
  const railLinks=[...document.querySelectorAll('.settings-nav a')], tabLinks=[...document.querySelectorAll('.tabs a')];
  const mark=(links,id)=>links.forEach(link=>link.getAttribute('href')===`#${id}` ? link.setAttribute('aria-current','page') : link.removeAttribute('aria-current'));
  function route(moved=false) {
    let id=decodeURIComponent(location.hash.slice(1));
    if (id==='assistant') id='assistant-model';
    let target=id ? document.getElementById(id) : null;
    let panel=target?.closest('[data-panel]');
    if (!panel || (panel.id==='people' && !isAdmin)) { panel=$('preferences'); target=panel; id='preferences'; }
    panels.forEach(item=>{ item.hidden=item!==panel; });
    if (panel.id==='assistant') { panes.forEach(pane=>{ pane.hidden=pane!==target; }); mark(tabLinks,id); }
    mark(railLinks,panel.id);
    if (moved) scrollTo(0,0);
  }
  addEventListener('hashchange',()=>route(true));
  route();
  // Browser notifications for due items; the bell panel in the top bar shares this setting.
  import('/assets/due-alerts.js?v=due-alerts-2').then(due=>{
    const button=$('dueNotifyToggle');
    const sync=()=>{
      if (!due.notificationsSupported()) { button.hidden=true; $('dueNotifyHint').textContent='This browser does not support notifications.'; return; }
      const blocked=Notification.permission==='denied';
      button.disabled=blocked; button.textContent=due.notificationsEnabled()?'Turn off':'Turn on';
      if (blocked) $('dueNotifyHint').textContent='Notifications are blocked for this site. Allow them in your browser settings to turn this on.';
    };
    button.addEventListener('click',async()=>{
      try { if (due.notificationsEnabled()) due.disableNotifications(); else await due.enableNotifications(); status('preferenceMessage',due.notificationsEnabled()?'Due-date notifications are on for this device.':'Due-date notifications are off.','success'); }
      catch (error) { status('preferenceMessage',error.message,'error'); }
      sync();
    });
    sync();
  }).catch(()=>{ $('dueNotifyToggle').hidden=true; });
  // A saved secret is write-only: the label shows a "saved" chip, the field stays empty.
  const note = (id, saved, otherwise = '', savedText = 'saved, leave blank to keep') => {
    const node = $(id);
    node.textContent = saved ? savedText : otherwise;
    if (saved) node.dataset.state = 'saved'; else delete node.dataset.state;
  };
  async function loadTmdb() {
    try {
      const data = await request('/films-settings.php');
      note('tmdbKeyNote', data.hasKey, '', 'saved, enter a new key to replace');
    } catch (error) { status('tmdbMessage', error.message, 'error'); }
  }
  $('tmdbSave').addEventListener('click', async () => {
    const key = $('tmdbKey').value.trim();
    if (!key) { status('tmdbMessage', 'Enter the TMDB API key first.', 'error'); return; }
    $('tmdbSave').disabled = true;
    try {
      await request('/films-settings.php', { key });
      $('tmdbKey').value = '';
      note('tmdbKeyNote', true, '', 'saved, enter a new key to replace');
      status('tmdbMessage', 'TMDB key saved.', 'success');
    } catch (error) { status('tmdbMessage', error.message, 'error'); }
    finally { $('tmdbSave').disabled = false; }
  });
  // Assistant: provider, Notion and per-tool opt-out. Secrets are write-only here.
  let assistantSettings = null, assistantBusy = false;
  async function assistantRequest(body) {
    const response = await fetch(body ? '/assistant.php' : '/assistant.php?view=settings', {method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', headers: {Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf } : {})}, ...(body ? { body: JSON.stringify(body) } : {})});
    let payload;
    try { payload = await response.json(); } catch { throw new Error('The server could not complete this request. Reload and try again.'); }
    if (!response.ok) throw new Error(payload.error?.message || 'Could not complete the request.');
    return payload.data ?? payload;
  }
  function renderTools(settings) {
    const groups = $('toolGroups');
    groups.replaceChildren();
    const enabled = new Set(settings.enabledTools.length ? settings.enabledTools : Object.values(settings.catalog).flat().map(tool => tool.name));
    for (const [group, tools] of Object.entries(settings.catalog)) {
      const wrap = document.createElement('div');
      wrap.className = 'tool-group';
      const heading = document.createElement('h3');
      heading.textContent = group;
      wrap.append(heading);
      for (const tool of tools) {
        const row = document.createElement('label');
        row.className = 'tool-row';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = enabled.has(tool.name);
        box.dataset.tool = tool.name;
        box.addEventListener('change', () => { $('assistantSave').disabled = false; });
        const text = document.createElement('span');
        text.className = 'tool-copy';
        const name = document.createElement('strong');
        name.textContent = tool.name;
        if (tool.mutating) { const tag = document.createElement('em'); tag.className = 'tool-tag'; tag.textContent = 'writes'; name.append(' ', tag); }
        const desc = document.createElement('small');
        desc.textContent = tool.description;
        text.append(name, desc);
        row.append(box, text);
        wrap.append(row);
      }
      groups.append(wrap);
    }
  }
  function renderAssistant() {
    const settings = assistantSettings;
    const provider = $('assistantProvider').value;
    $('assistantModelFields').hidden = provider === '';
    $('assistantBaseWrap').hidden = provider !== 'openai_compatible';
    const keySaved = settings.hasKey && settings.provider === provider;
    note('assistantKeyNote', keySaved, provider === 'openai_compatible' ? 'optional for a local 9router, needed for a remote one' : '');
    note('notionTokenNote', settings.hasNotionToken);
    note('typesafeKeyNote', settings.hasTypesafeKey);
    note('wahaKeyNote', settings.hasWahaKey);
    note('binderbyteKeyNote', settings.hasBinderbyteKey);
    $('assistantSave').disabled = true;
  }
  function setAssistantBusy(busy) {
    assistantBusy = busy;
    $('assistantLoadModels').disabled = busy;
    // Save stays disabled until something actually changes: on release the change
    // handlers, not this function, decide whether there is anything to save.
    if (busy) $('assistantSave').disabled = true;
  }
  async function loadAssistant() {
    try {
      assistantSettings = await assistantRequest();
      for (const provider of assistantSettings.providers) $('assistantProvider').append(new Option(provider.name, provider.id));
      $('assistantProvider').value = assistantSettings.provider;
      $('assistantModel').value = assistantSettings.model;
      $('assistantBaseUrl').value = assistantSettings.baseUrl;
      $('notionVersion').value = assistantSettings.notionVersion;
      $('wahaUrl').value = assistantSettings.wahaUrl || '';
      $('wahaSession').value = assistantSettings.wahaSession || '';
      $('wahaOwner').value = assistantSettings.wahaOwner || '';
      $('approvalMode').value = assistantSettings.approvalMode || 'smart';
      $('assistantAddress').value = assistantSettings.address ?? '';
      $('assistantPrompt').value = assistantSettings.systemPrompt;
      renderTools(assistantSettings);
      renderAssistant();
      setAssistantBusy(false);
    } catch (error) { status('assistantMessage', error.message, 'error'); }
  }
  $('assistantProvider').addEventListener('change', () => { $('assistantModel').value = ''; $('assistantModels').replaceChildren(); renderAssistant(); });
  $('assistantBaseUrl').addEventListener('input', () => { $('assistantSave').disabled = false; });
  for (const id of ['assistantKey', 'assistantModel', 'notionToken', 'typesafeKey', 'wahaUrl', 'wahaSession', 'wahaOwner', 'wahaKey', 'binderbyteKey', 'notionVersion', 'assistantPrompt', 'approvalMode', 'assistantAddress']) $(id).addEventListener('input', () => { $('assistantSave').disabled = false; });
  $('approvalMode').addEventListener('change', () => { $('assistantSave').disabled = false; });
  const NINE_ROUTER = { url: 'http://127.0.0.1:20128/v1', model: 'main2' };
  const looksLike9router = url => /:20128(\/|$)/.test(url);
  $('assistantLoadModels').addEventListener('click', async () => {
    if (assistantBusy) return;
    setAssistantBusy(true); status('assistantMessage', 'Connecting…');
    const baseUrl = $('assistantBaseUrl').value.trim();
    try {
      const { models } = await assistantRequest({ action: 'models', provider: $('assistantProvider').value, base_url: baseUrl, api_key: $('assistantKey').value.trim() });
      $('assistantModels').replaceChildren(...models.map(model => new Option(model.name === model.id ? model.id : model.name, model.id)));
      const wanted = $('assistantModel').value.trim();
      const known = wanted !== '' && models.some(model => model.id === wanted);
      const where = looksLike9router(baseUrl) ? 'Connected to 9router' : 'Connected';
      // 9router lists models without a key but refuses chat without one, so a listing alone proves nothing.
      const keyMissing = !$('assistantKey').value.trim() && !assistantSettings.hasKey;
      if (looksLike9router(baseUrl) && keyMissing) {
        status('assistantMessage', `${where}, ${models.length} models. 9router still needs its API key for chat: paste it in the API key field, then Save.`, 'error');
        $('assistantKey').focus();
        return;
      }
      if (!models.length) status('assistantMessage', `${where}, but it listed no models. Type a model ID instead.`);
      else if (known) status('assistantMessage', `${where}: ${models.length} models, ${wanted} is available. Press Save.`, 'success');
      else if (wanted) status('assistantMessage', `${where}: ${models.length} models, but “${wanted}” is not one of them. Pick another from the Model field.`);
      else status('assistantMessage', `${where}: ${models.length} models. Pick one from the Model field.`, 'success');
      if (!known) $('assistantModel').focus();
    } catch (error) {
      status('assistantMessage', looksLike9router(baseUrl) ? `${error.message} Is 9router running? Check ${baseUrl.replace(/\/v1\/?$/, '')} in a browser tab.` : error.message, 'error');
    }
    finally { setAssistantBusy(false); }
  });
  $('use9router').addEventListener('click', () => {
    if (![...$('assistantProvider').options].some(option => option.value === 'openai_compatible')) { status('assistantMessage', 'This server does not offer an OpenAI-compatible provider.', 'error'); return; }
    $('assistantProvider').value = 'openai_compatible';
    $('assistantBaseUrl').value = NINE_ROUTER.url;
    $('assistantModel').value = NINE_ROUTER.model;
    $('assistantModels').replaceChildren();
    renderAssistant();
    $('assistantSave').disabled = false;
    $('assistantLoadModels').click();
  });
  $('assistantForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (assistantBusy) return;
    setAssistantBusy(true); status('assistantMessage', 'Saving…');
    const enabled = [...document.querySelectorAll('#toolGroups input[data-tool]')].filter(box => box.checked).map(box => box.dataset.tool);
    const total = document.querySelectorAll('#toolGroups input[data-tool]').length;
    try {
      assistantSettings = await assistantRequest({
        action: 'save',
        provider: $('assistantProvider').value,
        model: $('assistantModel').value.trim(),
        base_url: $('assistantBaseUrl').value.trim(),
        api_key: $('assistantKey').value.trim(),
        notion_token: $('notionToken').value.trim(),
        typesafe_key: $('typesafeKey').value.trim(),
        waha_url: $('wahaUrl').value.trim(),
        waha_session: $('wahaSession').value.trim(),
        waha_owner: $('wahaOwner').value.trim(),
        waha_key: $('wahaKey').value.trim(),
        binderbyte_key: $('binderbyteKey').value.trim(),
        notion_version: $('notionVersion').value.trim(),
        approval_mode: $('approvalMode').value,
        address: $('assistantAddress').value.trim(),
        system_prompt: $('assistantPrompt').value,
        enabled_tools: enabled.length === total ? [] : enabled,
      });
      $('assistantKey').value = ''; $('notionToken').value = ''; $('typesafeKey').value = ''; $('wahaKey').value = ''; $('binderbyteKey').value = '';
      renderTools(assistantSettings); renderAssistant();
      status('assistantMessage', 'Assistant saved. Open the Assistant app to chat.', 'success');
    } catch (error) { status('assistantMessage', error.message, 'error'); }
    finally { setAssistantBusy(false); }
  });

  loadAccount();
})();
