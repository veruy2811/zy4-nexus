(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const state = { token: sessionStorage.getItem('zy4_token') || '', user: null, page: 'overview', consoleSocket: null };
  const api = async (path, options = {}) => {
    const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}), ...(options.headers || {}) };
    const response = await fetch('/api/v1' + path, { ...options, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error?.message || 'Request gagal (' + response.status + ')');
    return data.data || data;
  };
  const node = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  const button = (text, action, secondary = false) => { const b = node('button', text, secondary ? 'btn secondary' : 'btn'); b.type = 'button'; b.addEventListener('click', action); return b; };
  const panel = (title, subtitle) => { const p = node('section', undefined, 'panel'); p.append(node('h2', title)); if (subtitle) p.append(node('p', subtitle, 'muted')); return p; };
  const setMessage = (text, bad = false) => { const m = $('#app').hidden ? $('#auth-message') : $('#app-message'); m.textContent = text || ''; m.className = text ? (bad ? 'message error' : 'message') : 'message hidden'; };
  const showAuth = () => { $('#auth').hidden = false; $('#app').hidden = true; $('#auth-form').reset(); };
  const showApp = () => { $('#auth').hidden = true; $('#app').hidden = false; $('#user-label').textContent = state.user?.name || state.user?.email || 'User'; $('#role-label').textContent = state.user?.role || 'user'; ['admin-nav','admin-servers','admin-eggs'].forEach(id => { const el = $('#' + id); el.hidden = state.user?.role !== 'admin'; }); };
  const table = (headers, rows) => {
    const wrap = node('div', undefined, 'table-wrap'), t = node('table'), head = node('tr');
    headers.forEach(h => head.append(node('th', h))); const thead = node('thead'); thead.append(head); t.append(thead);
    const body = node('tbody');
    rows.forEach(row => { const tr = node('tr'); row.forEach(value => tr.append(node('td', value == null ? '—' : String(value)))); body.append(tr); });
    t.append(body); wrap.append(t); return wrap;
  };
  const closeConsole = () => {
    if (state.consoleSocket) {
      try { state.consoleSocket.close(1000, 'Console closed'); } catch {}
      state.consoleSocket = null;
    }
  };
  const openConsole = async server => {
    closeConsole();
    const section = node('section', undefined, 'panel console-panel');
    const heading = node('div', undefined, 'console-heading');
    heading.append(node('h2', 'Console · ' + server.name));
    const status = node('span', 'Menghubungkan…', 'muted');
    const close = button('Tutup console', () => { closeConsole(); status.textContent = 'Console ditutup.'; }, true);
    heading.append(status, close);
    const output = node('pre', 'Meminta tiket console…', 'console-output');
    section.append(heading, output);
    $('#content').append(section);
    try {
      const grant = await api('/servers/' + encodeURIComponent(server.id) + '/console-ticket', { method: 'POST' });
      if (!grant.ticket || !grant.websocketPath) throw new Error('Tiket console tidak valid.');
      const target = new URL(grant.websocketPath, window.location.href);
      target.searchParams.set('ticket', grant.ticket);
      target.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(target);
      state.consoleSocket = socket;
      output.textContent = '';
      socket.addEventListener('open', () => { status.textContent = 'Terhubung · log saja, tanpa input command'; });
      socket.addEventListener('message', event => {
        output.textContent += typeof event.data === 'string' ? event.data : '';
        if (output.textContent.length > 150000) output.textContent = output.textContent.slice(-120000);
        output.scrollTop = output.scrollHeight;
      });
      socket.addEventListener('close', event => {
        if (state.consoleSocket === socket) state.consoleSocket = null;
        status.textContent = event.code === 1000 ? 'Stream selesai.' : 'Koneksi console terputus.';
      });
      socket.addEventListener('error', () => { status.textContent = 'Gagal menerima stream console.'; });
    } catch (err) {
      status.textContent = 'Gagal terhubung.';
      output.textContent = err.message;
    }
  };
  const openFiles = async server => {
    closeConsole();
    const section = node('section', undefined, 'panel file-panel');
    const heading = node('div', undefined, 'file-heading');
    heading.append(node('h2', 'Files · ' + server.name));
    const status = node('span', 'Read-only · upload/edit/delete belum tersedia', 'muted');
    heading.append(status);
    const location = node('p', '/home/container', 'muted file-location');
    const listing = node('div', undefined, 'file-list');
    const preview = node('textarea', '', 'file-preview');
    preview.readOnly = true;
    preview.placeholder = 'Pilih file teks untuk melihat isinya (maksimal 8 MiB).';
    section.append(heading, location, listing, preview);
    $('#content').append(section);
    let currentPath = '';
    const join = (base, name) => base ? base + '/' + name : name;
    const showFile = async path => {
      status.textContent = 'Membaca ' + path + '…';
      try {
        const result = await api('/servers/' + encodeURIComponent(server.id) + '/files/read?path=' + encodeURIComponent(path));
        const raw = atob(result.contentBase64 || '');
        const bytes = Uint8Array.from(raw, char => char.charCodeAt(0));
        try {
          preview.value = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          preview.dataset.path = path;
          status.textContent = 'File dibuka · ' + result.size + ' bytes · read-only';
        } catch {
          preview.value = 'File biner atau encoding bukan UTF-8. Preview teks tidak tersedia.';
          preview.dataset.path = '';
          status.textContent = 'File tidak dapat dipratinjau sebagai teks.';
        }
      } catch (err) { status.textContent = err.message; }
    };
    const render = async path => {
      currentPath = path;
      location.textContent = '/home/container' + (path ? '/' + path : '');
      listing.replaceChildren();
      preview.value = '';
      if (path) listing.append(button('↑ Kembali', () => render(path.split('/').slice(0,-1).join('/')), true));
      status.textContent = 'Memuat daftar file…';
      try {
        const result = await api('/servers/' + encodeURIComponent(server.id) + '/files?path=' + encodeURIComponent(path));
        const entries = result.entries || [];
        entries.sort((a,b) => (a.kind === 'directory' ? 0 : 1) - (b.kind === 'directory' ? 0 : 1) || a.name.localeCompare(b.name));
        entries.forEach(entry => {
          const label = (entry.kind === 'directory' ? '📁 ' : entry.kind === 'file' ? '📄 ' : entry.kind === 'symlink' ? '↗ ' : '• ') + entry.name;
          if (entry.kind === 'directory') listing.append(button(label, () => render(join(path, entry.name)), true));
          else if (entry.kind === 'file') listing.append(button(label + (entry.size ? ' · ' + entry.size + ' B' : ''), () => showFile(join(path, entry.name)), true));
          else listing.append(node('span', label + (entry.kind === 'symlink' ? ' · blocked' : ''), 'file-entry-muted'));
        });
        if (!entries.length) listing.append(node('p', 'Folder kosong.', 'muted'));
        status.textContent = entries.length + ' item · hanya baca';
      } catch (err) { status.textContent = err.message; listing.append(node('p', 'Gagal memuat file.', 'muted')); }
    };
    await render('');
  };
  const loadOverview = async () => {
    closeConsole();
    const data = await api('/servers');
    const p = panel('Server kamu', 'Kelola server yang terhubung ke akun ini.');
    const servers = data.servers || [];
    if (!servers.length) p.append(node('p', 'Belum ada server. Admin dapat membuat server dari panel admin.', 'empty'));
    else {
      const wrap = node('div', undefined, 'table-wrap'), t = node('table'), head = node('tr'), body = node('tbody');
      ['Nama','Status','Node','RAM','CPU','Aksi'].forEach(v => head.append(node('th', v)));
      const thead = node('thead'); thead.append(head); t.append(thead);
      servers.forEach(server => {
        const tr = node('tr');
        [server.name,server.status,server.nodeId,server.memoryMb+' MB',server.cpuLimit+' vCPU'].forEach(v => tr.append(node('td',v)));
        const actions = node('td');
        const consoleButton = button('Console', () => openConsole(server), true); consoleButton.style.marginRight = '6px'; actions.append(consoleButton); const filesButton = button('Files', () => openFiles(server), true); actions.append(filesButton);
        ['start','stop','restart'].forEach(action => {
          const b = button(action, async () => {
            b.disabled = true; b.textContent = '…';
            try { await api('/servers/'+encodeURIComponent(server.id)+'/'+action,{method:'POST'}); setMessage('Perintah '+action+' dikirim untuk '+server.name+'.'); await loadOverview(); }
            catch(err) { setMessage(err.message,true); b.disabled = false; b.textContent = action; }
          }, true);
          b.style.marginRight = '6px'; actions.append(b);
        });
        tr.append(actions); body.append(tr);
      });
      t.append(body); wrap.append(t); p.append(wrap);
    }
    $('#content').replaceChildren(p);
  };
  const loadNodes = async () => {
    const data = await api('/admin/nodes'), p = panel('Nodes', 'Status koneksi dan kapasitas node.');
    p.append(table(['Nama', 'Node ID', 'Alamat', 'Status', 'CPU', 'RAM', 'Containers'], (data.nodes || []).map(n => [n.name, n.id, n.fqdn, n.status, n.cpuCores, n.memoryTotalMb ? n.memoryTotalMb + ' MB' : '—', n.containersCount])));
    const form = node('form', undefined, 'form-grid'); form.append(node('h3', 'Daftarkan node'));
    const name = node('input'); name.placeholder = 'Nama node'; name.required = true;
    const fqdn = node('input'); fqdn.placeholder = 'https://node.example.com/'; fqdn.required = true;
    const submit = node('button', 'Buat node', 'btn'); submit.type = 'submit';
    form.append(name, fqdn, submit); form.addEventListener('submit', async e => { e.preventDefault(); try { const r = await api('/admin/nodes', { method: 'POST', body: JSON.stringify({ name: name.value, fqdn: fqdn.value }) }); const out = node('pre', 'NODE ID: ' + r.node.id + '\nNODE TOKEN (simpan sekarang):\n' + r.token, 'token-box'); form.after(out); setMessage('Node dibuat. Simpan Node ID dan token; token hanya ditampilkan sekali.'); } catch(err) { setMessage(err.message, true); } });
    p.append(form);
    for (const n of data.nodes || []) {
      const section = node('div', undefined, 'node-image-section');
      section.append(node('h3', n.name + ' · Image allowlist'));
      const note = node('p', 'Persetujuan di panel ini belum menambahkan image ke ALLOWED_IMAGES daemon. Node tetap wajib memiliki allowlist lokal.', 'muted');
      section.append(note);
      const imageForm = node('form', undefined, 'form-grid');
      const imageInput = node('input'); imageInput.placeholder = 'ghcr.io/vendor/image:tag atau @sha256:digest'; imageInput.required = true;
      const add = node('button', 'Setujui image', 'btn secondary'); add.type = 'submit';
      imageForm.append(imageInput, add);
      imageForm.addEventListener('submit', async e => { e.preventDefault(); add.disabled = true; try { await api('/admin/nodes/'+encodeURIComponent(n.id)+'/images',{method:'POST',body:JSON.stringify({image:imageInput.value.trim()})}); setMessage('Image disetujui untuk '+n.name+'. Pastikan image juga ada di ALLOWED_IMAGES daemon.'); await loadNodes(); } catch(err) { setMessage(err.message,true); add.disabled = false; } });
      section.append(imageForm);
      try {
        const approved = await api('/admin/nodes/'+encodeURIComponent(n.id)+'/images');
        const list = approved.images || [];
        if (list.length) {
          const rows = list.map(item => [item.image, item.approvedAt ? new Date(item.approvedAt).toLocaleString() : '—']);
          section.append(table(['Image', 'Disetujui'], rows));
          list.forEach(item => {
            const revoke = button('Cabut '+item.image, async () => { try { await api('/admin/nodes/'+encodeURIComponent(n.id)+'/images/'+encodeURIComponent(item.id),{method:'DELETE'}); setMessage('Persetujuan image dicabut.'); await loadNodes(); } catch(err) { setMessage(err.message,true); } }, true);
            revoke.style.margin = '8px 8px 0 0'; section.append(revoke);
          });
        } else section.append(node('p','Belum ada image yang disetujui.','empty'));
      } catch(err) { section.append(node('p',err.message,'empty')); }
      p.append(section);
    }
    $('#content').replaceChildren(p);
  };
  const loadEggs = async () => {
    const data = await api('/admin/eggs'), p = panel('Egg Manager', 'Import Egg JSON Pterodactyl v2. Startup dan script instalasi akan dijalankan di container/helper container terisolasi.');
    const eggs = data.eggs || [];
    p.append(table(['Nest', 'Egg', 'Author', 'Status', 'Images', 'Installer image'], eggs.map(e => [e.nest, e.name, e.author, e.enabled ? 'Enabled' : 'Disabled', Object.keys(e.dockerImages || {}).join(', '), e.scripts?.installation?.container || '—'])));
    const form = node('form', undefined, 'form-grid'); form.append(node('h3', 'Import Egg dari GitHub'));
    const url = node('input'); url.type = 'url'; url.placeholder = 'https://github.com/owner/repo/blob/main/egg.json'; url.required = true;
    const nest = node('input'); nest.placeholder = 'Nama nest (opsional)';
    const submit = node('button', 'Import Egg', 'btn'); submit.type = 'submit';
    form.append(url, nest, submit); form.addEventListener('submit', async e => { e.preventDefault(); try { await api('/admin/eggs/import-url', { method: 'POST', body: JSON.stringify({ url: url.value, ...(nest.value ? { nestName: nest.value } : {}) }) }); setMessage('Egg berhasil diimpor.'); await loadEggs(); } catch(err) { setMessage(err.message, true); } });
    p.append(form);
    const jsonForm = node('form', undefined, 'form-grid'); jsonForm.append(node('h3', 'Import Egg dari file JSON'));
    const file = node('input'); file.type = 'file'; file.accept = '.json,application/json'; file.required = true;
    const fileNest = node('input'); fileNest.placeholder = 'Nama nest (opsional)';
    const fileSubmit = node('button', 'Import file JSON', 'btn secondary'); fileSubmit.type = 'submit';
    jsonForm.append(file, fileNest, fileSubmit);
    jsonForm.addEventListener('submit', async e => {
      e.preventDefault(); const selected = file.files && file.files[0]; if (!selected) return;
      if (selected.size > 256 * 1024) { setMessage('File Egg melebihi batas 256 KiB.', true); return; }
      fileSubmit.disabled = true;
      try {
        const egg = JSON.parse(await selected.text());
        await api('/admin/eggs/import', { method: 'POST', body: JSON.stringify({ egg, ...(fileNest.value ? { nestName: fileNest.value } : {}) }) });
        setMessage('Egg JSON berhasil diimpor. Pastikan image runtime dan installer disetujui pada node serta tercantum di ALLOWED_IMAGES daemon.'); await loadEggs();
      } catch(err) { setMessage(err instanceof SyntaxError ? 'File bukan JSON yang valid.' : err.message, true); fileSubmit.disabled = false; }
    });
    p.append(jsonForm); $('#content').replaceChildren(p);
  };
  const loadEggCatalog = async () => {
    const data = await api('/eggs'), p = panel('Katalog Egg', 'Pilih template server dari koleksi Egg Pterodactyl yang sudah diimpor admin.');
    const eggs = data.eggs || [];
    if (!eggs.length) p.append(node('p', 'Belum ada Egg yang tersedia.', 'empty'));
    const list = node('div', undefined, 'egg-catalog');
    eggs.forEach(egg => {
      const card = node('article', undefined, 'egg-card');
      card.append(node('h3', egg.name), node('p', (egg.nest || 'Tanpa nest') + ' · ' + (egg.author || 'Unknown author'), 'muted'));
      card.append(node('p', egg.description || 'Tidak ada deskripsi.', 'muted'));
      const detail = button('Lihat detail', async () => {
        detail.disabled = true;
        try {
          const result = await api('/eggs/' + encodeURIComponent(egg.id));
          const item = result.egg;
          const box = node('div', undefined, 'egg-detail');
          box.append(node('h3', item.name + ' · Detail'));
          box.append(node('p', 'Startup metadata: ' + (item.startup || 'Tidak tersedia'), 'muted'));
          box.append(node('h4', 'Docker images'));
          box.append(node('pre', Object.entries(item.dockerImages || {}).map(([label, image]) => label + ': ' + image).join('\n') || 'Tidak ada image'));
          box.append(node('h4', 'Variabel'));
          const variables = (item.variables || []).map(v => [v.name, v.env_variable, v.default_value, v.user_editable ? 'Bisa diubah' : 'Terkunci', v.rules || '—']);
          if (variables.length) box.append(table(['Nama','Key','Default','Akses','Rules'], variables));
          else box.append(node('p', 'Egg ini tidak memiliki variabel.', 'muted'));
          box.append(node('p', 'Startup Egg dijalankan di container Linux. Script instalasi dijalankan di helper container terisolasi dengan akses hanya ke volume server.', 'muted'));
          card.append(box);
        } catch (err) { setMessage(err.message, true); }
        finally { detail.disabled = false; }
      }, true);
      card.append(detail); list.append(card);
    });
    p.append(list); $('#content').replaceChildren(p);
  };
  const loadAdminServers = async () => {
    const [data, usersData, nodesData, eggsData] = await Promise.all([
      api('/admin/servers'), api('/admin/users?limit=100'), api('/admin/nodes'), api('/eggs')
    ]);
    const p = panel('Semua server', 'Daftar server di seluruh node.');
    p.append(table(['Nama', 'Owner', 'Node', 'Status', 'Image', 'Egg', 'RAM'], (data.servers || []).map(s => [s.name, s.ownerId, s.nodeId, s.status, s.image, s.eggId || 'Custom image', s.memoryMb + ' MB'])));
    const eggs = eggsData.eggs || [];
    const form = node('form', undefined, 'form-grid');
    form.append(node('h3', 'Buat server baru'));
    const name = node('input'); name.placeholder = 'Nama server'; name.required = true;
    const owner = node('select'); owner.required = true; owner.append(new Option('Pilih pemilik',''));
    (usersData.users || []).forEach(u => owner.append(new Option(u.name+' · '+u.email,u.id)));
    const target = node('select'); target.required = true; target.append(new Option('Pilih node online',''));
    (nodesData.nodes || []).filter(n => n.status === 'online').forEach(n => target.append(new Option(n.name+' · '+n.fqdn,n.id)));
    const mode = node('select'); mode.append(new Option('Pakai Pterodactyl Egg','egg'), new Option('Pakai custom Docker image','image'));
    const eggSelect = node('select'); eggSelect.append(new Option('Pilih Egg',''));
    eggs.forEach(e => eggSelect.append(new Option(e.nest + ' · ' + e.name,e.id)));
    const image = node('select'); image.required = true; image.append(new Option('Pilih node terlebih dahulu',''));
    const variablesBox = node('div', undefined, 'egg-env-fields');
    const memory = node('input'); memory.type='number'; memory.min='256'; memory.max='8192'; memory.value='1024'; memory.required=true; memory.placeholder='RAM (MB)';
    const cpu = node('input'); cpu.type='number'; cpu.min='0.25'; cpu.max='4'; cpu.step='0.25'; cpu.value='1'; cpu.required=true; cpu.placeholder='CPU';
    const submit = node('button','Buat server','btn'); submit.type='submit';
    const modeHint = node('p', 'Egg startup dijalankan di container Linux. Script instalasi dijalankan di helper container terisolasi; image installer juga harus disetujui di node.', 'muted');
    let approvedImages = [];
    const selectedEgg = () => eggs.find(e => e.id === eggSelect.value);
    const refreshImages = () => {
      const egg = mode.value === 'egg' ? selectedEgg() : null;
      const choices = egg
        ? approvedImages.filter(item => Object.values(egg.dockerImages || {}).includes(item.image))
        : approvedImages;
      image.replaceChildren(new Option(choices.length ? 'Pilih image yang disetujui' : 'Tidak ada image yang cocok/disetujui',''));
      choices.forEach(item => image.append(new Option(item.image,item.image)));
    };
    const renderEggVariables = () => {
      variablesBox.replaceChildren();
      const egg = selectedEgg();
      if (mode.value !== 'egg' || !egg) return;
      variablesBox.append(node('h4','Environment Egg'));
      (egg.variables || []).forEach(variable => {
        const label = node('label', variable.name + ' · ' + variable.env_variable);
        const input = node('input');
        input.dataset.envKey = variable.env_variable;
        input.value = variable.default_value == null ? '' : String(variable.default_value);
        input.placeholder = variable.description || variable.env_variable;
        input.disabled = variable.user_editable !== true;
        input.required = String(variable.rules || '').split('|').includes('required') && variable.user_editable === true;
        if (variable.field_type === 'password') input.type = 'password';
        variablesBox.append(label,input);
      });
    };
    const loadApprovedImages = async () => {
      approvedImages = [];
      if (!target.value) { refreshImages(); return; }
      try {
        const approved = await api('/admin/nodes/'+encodeURIComponent(target.value)+'/images');
        approvedImages = approved.images || [];
        refreshImages();
      } catch(err) { image.replaceChildren(new Option('Gagal memuat image','')); setMessage(err.message,true); }
    };
    target.addEventListener('change', loadApprovedImages);
    mode.addEventListener('change', () => { eggSelect.hidden = mode.value !== 'egg'; variablesBox.hidden = mode.value !== 'egg'; modeHint.hidden = mode.value !== 'egg'; refreshImages(); renderEggVariables(); });
    eggSelect.addEventListener('change', () => { refreshImages(); renderEggVariables(); });
    form.append(name,owner,target,mode,eggSelect,image,variablesBox,modeHint,memory,cpu,submit);
    eggSelect.hidden = false; variablesBox.hidden = false; modeHint.hidden = false;
    if (!eggs.length) {
      mode.replaceChildren(new Option('Custom Docker image (belum ada Egg aktif)','image'));
      mode.value = 'image'; eggSelect.hidden = true; variablesBox.hidden = true; modeHint.hidden = true;
    }
    form.addEventListener('submit',async e=>{
      e.preventDefault(); submit.disabled=true;
      try {
        const environment = {};
        variablesBox.querySelectorAll('[data-env-key]').forEach(input => { if (input.disabled) return; environment[input.dataset.envKey] = input.value; });
        const payload = {
          name:name.value, ownerId:owner.value, nodeId:target.value, image:image.value,
          memoryMb:Number(memory.value), cpuLimit:Number(cpu.value), ports:[]
        };
        if (mode.value === 'egg') { payload.eggId = eggSelect.value; payload.environment = environment; }
        await api('/admin/servers',{method:'POST',body:JSON.stringify(payload)});
        setMessage('Server berhasil dibuat.'); await loadAdminServers();
      } catch(err){setMessage(err.message,true);submit.disabled=false;}
    });
    p.append(form); $('#content').replaceChildren(p);
  };
  const navigate = async page => {
    closeConsole();
    state.page = page; document.querySelectorAll('[data-page]').forEach(b => b.classList.toggle('active', b.dataset.page === page));
    setMessage(''); $('#content').replaceChildren(node('p', 'Memuat…', 'muted'));
    try {
      if (page === 'overview') await loadOverview();
      else if (page === 'nodes') await loadNodes();
      else if (page === 'eggs') await loadEggs();
      else if (page === 'catalog') await loadEggCatalog();
      else if (page === 'servers') await loadAdminServers();
      else if (page === 'account') { const p = panel('Akun', 'Informasi akun yang sedang masuk.'); p.append(node('p', state.user.email), node('p', 'Role: ' + state.user.role)); $('#content').replaceChildren(p); }
    } catch (err) { setMessage(err.message, true); $('#content').replaceChildren(node('p', 'Tidak dapat memuat data.', 'empty')); }
  };
  const enter = async token => {
    state.token = token; sessionStorage.setItem('zy4_token', token);
    try { const r = await api('/auth/me'); state.user = r.user; showApp(); await navigate('overview'); }
    catch (err) { state.token = ''; sessionStorage.removeItem('zy4_token'); showAuth(); setMessage(err.message, true); }
  };
  $('#auth-form').addEventListener('submit', async e => {
    e.preventDefault(); const form = new FormData(e.currentTarget), mode = form.get('mode');
    try { const r = await api('/auth/' + mode, { method: 'POST', body: JSON.stringify({ email: form.get('email'), password: form.get('password'), ...(mode === 'register' ? { name: form.get('name') } : {}) }) }); await enter(r.accessToken); }
    catch(err) { setMessage(err.message, true); }
  });
  $('#auth-mode').addEventListener('click', () => {
    const register = $('#auth-form').dataset.mode !== 'register'; $('#auth-form').dataset.mode = register ? 'register' : 'login';
    $('#name-field').hidden = !register; $('#name-field input').required = register; $('#auth-submit').textContent = register ? 'Buat akun' : 'Masuk';
    $('#auth-mode').textContent = register ? 'Sudah punya akun? Masuk' : 'Belum punya akun? Daftar';
    $('#auth-form input[name=mode]').value = register ? 'register' : 'login';
  });
  document.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => navigate(b.dataset.page)));
  $('#logout').addEventListener('click', async () => { closeConsole(); try { await api('/auth/logout', { method: 'POST' }); } catch {} state.token = ''; state.user = null; sessionStorage.removeItem('zy4_token'); showAuth(); setMessage('Kamu sudah keluar.'); });
  if (state.token) enter(state.token); else showAuth();
})();