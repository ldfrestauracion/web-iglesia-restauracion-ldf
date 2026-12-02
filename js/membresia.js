(() => {
  const local = ['127.0.0.1', 'localhost'].includes(location.hostname);
  const endpoint = (local ? 'http://127.0.0.1:8788' : '') + '/api/membresia/';
  const form = document.querySelector('#member-form');
  const fields = document.querySelector('#member-fields');
  const signIn = document.querySelector('#member-signin');
  const name = document.querySelector('#member-name');
  const notice = document.querySelector('#member-status');
  const demo = document.querySelector('#member-demo');
  const family = document.querySelector('#member-family');
  const childrenList = document.querySelector('#member-children');
  const newChildren = document.querySelector('#member-new-children');
  const familyAddress = document.querySelector('#member-family-address');
  const addChild = document.querySelector('#member-add-child');
  let token;
  let pending;
  let original;

  function showStatus(message, isError = false) {
    notice.textContent = message;
    notice.classList.toggle('is-error', isError);
    notice.hidden = !message;
  }

  async function api(path, body) {
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(endpoint + path, {
      method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store', signal: AbortSignal.timeout(20000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'El servicio de membresía no está disponible en este momento.');
    return result;
  }

  function signOut() {
    token = undefined;
    pending = undefined;
    original = undefined;
    fields.replaceChildren();
    newChildren.replaceChildren();
    childrenList.replaceChildren();
    familyAddress.textContent = '';
    family.hidden = true;
    addChild.disabled = false;
    name.textContent = '';
    form.hidden = true;
    signIn.hidden = false;
    showStatus('');
  }

  function renderFamily(data) {
    if (!data) return;
    familyAddress.textContent = data.address || 'La dirección se completará desde tu ficha.';
    for (const child of data.children) {
      const item = document.createElement('li');
      item.textContent = [child.name, child.birth].filter(Boolean).join(' · ');
      childrenList.append(item);
    }
    family.hidden = false;
  }

  addChild.addEventListener('click', () => {
    if (newChildren.childElementCount >= 8) return;
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = 'Nuevo hijo';
    const nameLabel = document.createElement('label');
    nameLabel.textContent = 'Nombre completo';
    const childName = document.createElement('input');
    childName.required = true;
    childName.maxLength = 160;
    childName.dataset.childName = '';
    nameLabel.append(childName);
    const birthLabel = document.createElement('label');
    birthLabel.textContent = 'Fecha de nacimiento';
    const birth = document.createElement('input');
    birth.type = 'date';
    birth.required = true;
    birth.dataset.childBirth = '';
    birthLabel.append(birth);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'site-button';
    remove.textContent = 'Quitar';
    remove.addEventListener('click', () => { group.remove(); addChild.disabled = false; addChild.focus(); });
    group.append(legend, nameLabel, birthLabel, remove);
    newChildren.append(group);
    addChild.disabled = newChildren.childElementCount >= 8;
    childName.focus();
  });

  async function authenticate(credential) {
    signOut();
    token = credential;
    showStatus('Buscando tu ficha…');
    try {
      const profile = await api('ficha');
      if (token !== credential) return;
      name.textContent = profile.name;
      original = Object.fromEntries(profile.fields.map(field => [field.key, field.value]));
      for (const field of profile.fields) {
        const label = document.createElement('label');
        label.textContent = field.label;
        const input = document.createElement('input');
        input.name = field.key;
        input.maxLength = field.maxLength;
        if (field.key === 'contact') input.type = 'email';
        if (field.key === 'phone') input.type = 'tel';
        input.value = field.value;
        label.append(input);
        fields.append(label);
      }
      renderFamily(profile.family);
      showStatus('');
      signIn.hidden = true;
      form.hidden = false;
      name.focus();
    } catch (error) {
      if (token !== credential) return;
      signOut();
      showStatus(error.message, true);
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!token || form.dataset.saving) return;
    const values = Object.fromEntries([...new FormData(form)].filter(([key, value]) => value.trim() !== original[key]));
    const children = [...newChildren.children].map(group => ({
      name: group.querySelector('[data-child-name]').value, birth: group.querySelector('[data-child-birth]').value,
    }));
    if (!Object.keys(values).length && !children.length) { showStatus('Cambia un dato o agrega un hijo antes de enviar.', true); return; }
    const button = form.querySelector('button[type="submit"]');
    const activeToken = token;
    const draft = JSON.stringify({ values, children });
    if (pending?.draft !== draft) pending = { id: crypto.randomUUID(), draft };
    form.dataset.saving = 'true';
    button.disabled = true;
    try {
      await api('solicitudes', { id: pending.id, values, children });
      if (token !== activeToken) return;
      signOut();
      showStatus('Enviamos tu actualización a secretaría para revisión.');
    } catch (error) {
      if (token === activeToken) showStatus(error.message, true);
    } finally {
      delete form.dataset.saving;
      button.disabled = false;
    }
  });
  document.querySelector('#member-signout').addEventListener('click', signOut);
  demo.addEventListener('click', () => { void authenticate('demo-member'); });

  async function start() {
    try {
      const config = await api('config');
      if (config.demo && local) { demo.hidden = false; return; }
      const tag = document.createElement('script');
      tag.src = 'https://accounts.google.com/gsi/client';
      tag.async = true;
      tag.addEventListener('error', () => showStatus('No se pudo cargar el inicio de sesión de Google.', true));
      tag.addEventListener('load', () => {
        google.accounts.id.initialize({ client_id: config.clientId, callback: ({ credential }) => { void authenticate(credential); } });
        google.accounts.id.renderButton(document.querySelector('#google-signin'), { theme: 'outline', size: 'large', locale: 'es', text: 'signin_with' });
      });
      document.head.append(tag);
    } catch (error) {
      showStatus(error.message, true);
    }
  }
  window.addEventListener('pagehide', signOut);
  void start();
})();
