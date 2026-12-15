window.mytrackerUI.initData = function ({ csrf, formRequest, errorToast }) {
  const ui = window.mytrackerUI;
  const exportHours = document.getElementById('export-hours');
  const exportLink = document.getElementById('export-link');
  const updateExport = () => {
    const hours = exportHours.value;
    exportLink.href = hours === '0' ? '/api/export' : `/api/export?hours=${hours}`;
  };
  exportHours.onchange = updateExport;
  updateExport();

  function downloadError(frame) {
    const raw = frame.contentDocument?.body?.textContent?.trim();
    if (!raw) return null;
    try {
      const body = JSON.parse(raw);
      return body.error || { message: raw };
    } catch (_) {
      return { message: raw.slice(0, 240) };
    }
  }

  let forwardingDownload = false;
  const downloads = new Set();
  function nativeDownload(event) {
    if (forwardingDownload || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (ui.isPaused?.()) {
      ui.toast('Sign in to resume before downloading', 'warning');
      return;
    }
    const link = event.currentTarget;
    const id = [...crypto.getRandomValues(new Uint32Array(4))].join('-');
    const frame = createDownloadFrame(id);
    const target = link.target;
    const href = link.getAttribute('href');
    const url = new URL(link.href);
    url.searchParams.set('download_id', id);
    link.href = url.href;
    link.target = frame.name;
    forwardingDownload = true;
    try { link.click(); } finally {
      forwardingDownload = false;
      link.setAttribute('href', href);
      if (target) link.target = target;
      else link.removeAttribute('target');
    }
  }

  function createDownloadFrame(id) {
    const frame = document.createElement('iframe');
    frame.name = `download-${id}`;
    frame.title = '';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:absolute;width:1px;height:1px;border:0;left:-10000px;top:-10000px';
    const cookie = `mytracker-download-${id}`;
    let poll;
    const cleanup = () => {
      clearInterval(poll);
      frame.remove();
      downloads.delete(cleanup);
      document.cookie = `${cookie}=; Max-Age=0; Path=/; SameSite=Strict`;
    };
    const onLoad = () => {
      if (frame.contentDocument?.location?.href === 'about:blank') return;
      const error = downloadError(frame);
      if (!error) {
        cleanup();
        return;
      }
      cleanup();
      if (error.code === 'unauthorized') {
        ui.toast('Sign in to resume before downloading', 'error');
        ui.request('/api/sessions', { cache: 'no-store' }).catch(() => {});
      } else {
        ui.toast(error.message || 'Download failed', 'error');
      }
    };
    frame.addEventListener('load', onLoad);
    frame.addEventListener('error', () => {
      cleanup();
      ui.toast('Download failed', 'error');
    }, { once: true });
    poll = setInterval(() => {
      if (document.cookie.split('; ').some(value => value === `${cookie}=1`)) cleanup();
    }, 250);
    downloads.add(cleanup);
    document.body.append(frame);
    return frame;
  }

  addEventListener('pagehide', () => { downloads.forEach(cleanup => cleanup()); });

  exportLink.addEventListener('click', nativeDownload);

  const gpxUser = document.getElementById('gpx-user');
  const gpxDevice = document.getElementById('gpx-device');
  const gpxExport = document.getElementById('gpx-export');
  function updateGPXExport() { gpxExport.href = `/api/export/gpx?${new URLSearchParams({ user: gpxUser.value, device: gpxDevice.value })}`; }
  gpxUser.oninput = gpxDevice.oninput = updateGPXExport;
  gpxExport.addEventListener('click', nativeDownload);

  function bindImport(formID, path, inputID, gpx = false) {
    const input = document.getElementById(inputID);
    document.getElementById(formID).onsubmit = event => {
      event.preventDefault();
      const body = new FormData();
      body.append('file', input.files[0]);
      if (gpx) {
        if (!gpxUser.value.trim() || !gpxDevice.value.trim()) {
          ui.toast('Enter a user and device for this track.', 'error');
          return;
        }
        body.append('user', gpxUser.value);
        body.append('device', gpxDevice.value);
      }
      return ui.withButton(event.submitter, async () => {
        const result = await ui.request(path, { method: 'POST', headers: { 'X-CSRF-Token': csrf }, body });
        const proofs = gpx ? '' : `, proofs ${result.proofs}`;
        const pending = result.cleanup_pending ? ', cleanup pending' : '';
        ui.toast(`Imported ${result.imported}, skipped ${result.skipped}${proofs}${pending}`, pending ? 'warning' : 'success');
        input.value = '';
      }, 'Importing').catch(errorToast);
    };
  }
  bindImport('import-form', '/api/import', 'import-file');
  bindImport('gpx-import-form', '/api/import/gpx', 'gpx-file', true);

  function unix(id) {
    const value = document.getElementById(id).value;
    if (!value) return 0;
    const seconds = Math.floor(new Date(value).getTime() / 1000);
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Date must be after 1970-01-01');
    return seconds;
  }
  document.getElementById('delete-form').onsubmit = event => {
    event.preventDefault();
    return ui.withButton(document.getElementById('delete-preview'), async () => {
      const from = unix('delete-from'); const to = unix('delete-to');
      if (!from && !to) { ui.toast('From or To is required', 'error'); return; }
      if (from && to && from > to) { ui.toast('From must not exceed To', 'error'); return; }
      const preview = await ui.request(`/api/delete-preview?${new URLSearchParams({ from, to })}`);
      if (!preview.locations) { ui.toast('No locations match this range', 'info'); return; }
      const purge = document.getElementById('delete-purge-backups').checked;
      const oldest = preview.oldest_backup_at ? ` Oldest backup: ${preview.oldest_backup_at}.` : '';
      const message = `${preview.locations} locations and about ${preview.proofs} proofs will be deleted. ${preview.backups} existing backups remain.${oldest}${purge ? ' Existing backups will be purged after a verified post-delete backup.' : ''}`;
      if (!await ui.confirm({ title: 'Delete location range?', message, confirmLabel: 'Delete locations', danger: true, requiredText: 'DELETE' })) return;
      const result = await formRequest('POST', '/api/delete', { from, to, confirm: 'DELETE', purge_backups: purge ? '1' : '0' });
      ui.toast(`${result.deleted} locations deleted${result.purge_pending ? '; cleanup pending' : ''}`, result.purge_pending ? 'info' : 'success');
    }, 'Checking').catch(errorToast);
  };
};
