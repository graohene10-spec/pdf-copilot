import { ping } from './transfer.mjs';

const toggle = document.querySelector('#enabled');
const status = document.querySelector('#status');
ping().then(connected => {
  status.dataset.state = connected ? 'on' : 'off';
  status.querySelector('span').textContent = connected ? '已连接' : '未连接';
});

const { enabled } = await chrome.storage.local.get({ enabled: true });
toggle.checked = enabled;
toggle.disabled = false;
toggle.addEventListener('change', () => chrome.storage.local.set({ enabled: toggle.checked }));
