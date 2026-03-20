import QRCode from 'qrcode';
import { fetchDetailedWalletInsights } from './tron-insights.js';
import { WALLET_ORDER, getWalletProfile } from './wallets.js';

const WC_PROJECT_ID = 'd25e40ff116d1b959932c04dfe3b51c5';
const TRON_FULL_HOST = 'https://api.trongrid.io';
const WALLETCONNECT_INDEXED_DB_NAMES = ['WALLET_CONNECT_V2_INDEXED_DB', 'walletconnect', 'keyvaluestorage'];
const WALLETCONNECT_STORAGE_PREFIXES = ['wc@2', 'walletconnect'];
const TRON_API_KEY = '';
const USDT_TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const CONNECT_TIMEOUT_MS = 45_000;
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

const metadata = {
  name: 'AMLBot',
  description: 'Trust Wallet AML screening for TRON operations',
  url: window.location.origin,
  icons: [`data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#09172f"/><path d="M32 10l17 10v12c0 11-7.7 18-17 22C22.7 50 15 43 15 32V20l17-10z" fill="#257cff"/><path d="M25 31l5 5 10-11" stroke="white" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>')}`]
};

const USDT_MIN_ABI = [
  {
    constant: true,
    inputs: [{ name: 'who', type: 'address' }],
    name: 'balanceOf',
    outputs: [{ name: '', type: 'uint256' }],
    stateMutability: 'view',
    type: 'function'
  }
];

const state = {
  connectedWallet: null,
  connectedAddress: '',
  connectedChainId: 'tron:0x2b6653dc',
  selectedWalletId: 'trust',
  walletEventsUnsubscribe: []
};

let walletConnectAdapterModulePromise;
let qrModal;

function debugLog(scope, message, details) {
  const timestamp = new Date().toISOString();
  if (typeof details === 'undefined') {
    console.log(`[AMLBot][${timestamp}][${scope}] ${message}`);
  } else {
    console.log(`[AMLBot][${timestamp}][${scope}] ${message}`, details);
  }
}

function shorten(value, left = 6, right = 6) {
  if (!value || value.length < left + right + 3) return value;
  return `${value.slice(0, left)}...${value.slice(-right)}`;
}

function isMobileBrowser() {
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');
}

function formatDateTime(value) {
  return new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'medium',
    timeStyle: 'medium'
  }).format(value);
}

function formatAmount(value, suffix) {
  return `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} ${suffix}`;
}

function isRetryableHttpError(error) {
  const status = Number(error?.response?.status || error?.status || 0);
  return RETRYABLE_STATUS_CODES.has(status);
}

async function withRetry(task, attempts = 3, delayMs = 400, label = 'rpc_call') {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await task();
      return result;
    } catch (error) {
      lastError = error;
      const retryable = isRetryableHttpError(error);
      debugLog('withRetry', `Attempt ${attempt}/${attempts} failed`, {
        label,
        retryable,
        message: error?.message || String(error)
      });
      if (!retryable || attempt === attempts) break;
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
  throw lastError;
}

async function ensureBufferPolyfill() {
  if (typeof globalThis.Buffer === 'undefined') {
    const { Buffer } = await import('buffer');
    globalThis.Buffer = Buffer;
  }
  if (typeof globalThis.process === 'undefined') {
    globalThis.process = { env: {} };
  }
}

async function ensureTronWalletConnectAdapter() {
  if (!walletConnectAdapterModulePromise) {
    walletConnectAdapterModulePromise = import('@tronweb3/walletconnect-tron');
  }
  return walletConnectAdapterModulePromise;
}

function createTronWeb(address) {
  const headers = TRON_API_KEY ? { 'TRON-PRO-API-KEY': TRON_API_KEY } : undefined;
  const tronWeb = new window.TronWeb({ fullHost: TRON_FULL_HOST, headers });
  if (address) tronWeb.setAddress(address);
  return tronWeb;
}

function validateTronAddress(value) {
  return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value || '');
}

function getOpenInTrustWalletUrl() {
  return `https://link.trustwallet.com/open_url?coin_id=195&url=${encodeURIComponent(window.location.href)}`;
}

function ensureQrModal() {
  if (qrModal) return qrModal;

  const root = document.createElement('div');
  root.id = 'walletQrModal';
  root.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.78);display:none;align-items:center;justify-content:center;z-index:9999;padding:16px;';
  root.innerHTML = `
    <div style="width:min(430px,100%);background:#0f1728;color:#fff;border-radius:16px;padding:20px;box-shadow:0 20px 60px rgba(0,0,0,.4);">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
        <h3 id="walletModalTitle" style="margin:0;font-size:20px;">Connect wallet</h3>
        <button id="walletQrClose" type="button" style="border:none;background:transparent;color:#fff;font-size:22px;cursor:pointer;">×</button>
      </div>
      <p id="walletQrHint" style="opacity:.84;margin:10px 0 14px;">Scan QR в выбранном кошельке или откройте приложение кнопкой ниже.</p>
      <div style="background:#fff;border-radius:12px;padding:12px;display:flex;justify-content:center;"><canvas id="walletQrCanvas" width="256" height="256"></canvas></div>
      <div style="display:grid;gap:10px;margin-top:14px;">
        <a id="walletOpenAppBtn" href="#" target="_blank" rel="noopener" style="display:block;text-align:center;text-decoration:none;background:#257cff;color:#fff;font-weight:600;padding:10px 12px;border-radius:10px;">Open wallet app</a>
        <button id="walletCopyUriBtn" type="button" style="border:1px solid #305286;background:#16223a;color:#d9e7ff;font-weight:600;padding:10px 12px;border-radius:10px;cursor:pointer;">Copy WalletConnect URI</button>
      </div>
    </div>`;

  document.body.appendChild(root);
  root.querySelector('#walletQrClose')?.addEventListener('click', () => {
    root.style.display = 'none';
  });
  root.addEventListener('click', (event) => {
    if (event.target === root) root.style.display = 'none';
  });

  qrModal = {
    root,
    title: root.querySelector('#walletModalTitle'),
    hint: root.querySelector('#walletQrHint'),
    canvas: root.querySelector('#walletQrCanvas'),
    openBtn: root.querySelector('#walletOpenAppBtn'),
    copyBtn: root.querySelector('#walletCopyUriBtn')
  };

  return qrModal;
}

async function showWalletConnectQr(uri, walletId) {
  const walletProfile = getWalletProfile(walletId);
  const modal = ensureQrModal();
  const links = walletProfile.buildLinks(uri);

  modal.root.style.display = 'flex';
  modal.title.textContent = `Connect ${walletProfile.label}`;
  modal.openBtn.href = links.universal;
  modal.openBtn.textContent = `Open ${walletProfile.label}`;

  modal.hint.textContent = isMobileBrowser()
    ? `Нажмите Open ${walletProfile.label}, затем подтвердите подключение в приложении.`
    : `Сканируйте QR-код в ${walletProfile.label}. Если deeplink не поддерживается, используйте QR.`;

  await QRCode.toCanvas(modal.canvas, uri, {
    width: 256,
    margin: 1,
    color: { dark: '#0f1728', light: '#ffffff' }
  });

  modal.copyBtn.onclick = async () => {
    await navigator.clipboard.writeText(uri);
    modal.copyBtn.textContent = 'URI copied';
    setTimeout(() => {
      modal.copyBtn.textContent = 'Copy WalletConnect URI';
    }, 1400);
  };

  if (isMobileBrowser()) {
    window.open(links.universal, '_blank', 'noopener');
    if (links.scheme) {
      setTimeout(() => {
        window.location.href = links.scheme;
      }, 250);
    }
  }
}

function hideWalletConnectQr() {
  if (qrModal) qrModal.root.style.display = 'none';
}

function disposeWalletListeners() {
  for (const unsub of state.walletEventsUnsubscribe) {
    try {
      unsub();
    } catch {
      // noop
    }
  }
  state.walletEventsUnsubscribe = [];
}

function registerWalletListeners(wallet) {
  disposeWalletListeners();
  const unsubAccounts = wallet.on('accountsChanged', (accounts) => {
    const nextAddress = accounts?.[0] || '';
    state.connectedAddress = validateTronAddress(nextAddress) ? nextAddress : '';
    setSessionState();
  });
  const unsubDisconnect = wallet.on('disconnect', () => {
    state.connectedAddress = '';
    state.connectedWallet = null;
    setSessionState();
  });
  state.walletEventsUnsubscribe = [unsubAccounts, unsubDisconnect].filter(Boolean);
}

async function clearWalletConnectIndexedDb() {
  if (!('indexedDB' in window)) return;

  await Promise.all(WALLETCONNECT_INDEXED_DB_NAMES.map((databaseName) => new Promise((resolve) => {
    try {
      const request = window.indexedDB.deleteDatabase(databaseName);
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    } catch {
      resolve();
    }
  })));
}

function clearWalletConnectStorage(storage) {
  if (!storage) return;
  const keys = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key) keys.push(key);
  }
  for (const key of keys) {
    if (WALLETCONNECT_STORAGE_PREFIXES.some((prefix) => key.toLowerCase().startsWith(prefix))) {
      storage.removeItem(key);
    }
  }
}

async function resetWalletConnectState(reason = 'unknown') {
  debugLog('resetWalletConnectState', 'Resetting cached WalletConnect state', { reason });

  if (state.connectedWallet) {
    try {
      await state.connectedWallet.disconnect();
    } catch {
      // noop
    }
  }

  disposeWalletListeners();
  state.connectedWallet = null;
  state.connectedAddress = '';

  clearWalletConnectStorage(window.localStorage);
  clearWalletConnectStorage(window.sessionStorage);
  await clearWalletConnectIndexedDb();
  hideWalletConnectQr();
  setSessionState();
}

function renderWalletSwitcher() {
  const connectWalletBtn = document.getElementById('connectWalletBtn');
  if (!connectWalletBtn?.parentElement) return;

  const row = document.createElement('div');
  row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;';

  WALLET_ORDER.forEach((walletId) => {
    const profile = getWalletProfile(walletId);
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = profile.label;
    button.className = 'btn btn-secondary';
    button.style.padding = '8px 10px';
    button.style.fontSize = '13px';

    const syncActive = () => {
      button.style.opacity = state.selectedWalletId === walletId ? '1' : '0.72';
      button.style.outline = state.selectedWalletId === walletId ? '2px solid #257cff' : 'none';
    };

    button.addEventListener('click', () => {
      state.selectedWalletId = walletId;
      row.querySelectorAll('button').forEach((btn) => {
        btn.style.opacity = '0.72';
        btn.style.outline = 'none';
      });
      syncActive();

      const span = connectWalletBtn.querySelector('span');
      if (span) span.textContent = `Connect ${profile.label}`;
    });

    row.appendChild(button);
    syncActive();
  });

  connectWalletBtn.parentElement.appendChild(row);
}

async function connectWalletTron(walletId) {
  await ensureBufferPolyfill();
  const { WalletConnectWallet, WalletConnectChainID } = await ensureTronWalletConnectAdapter();

  const wallet = new WalletConnectWallet({
    network: WalletConnectChainID.Mainnet,
    options: {
      projectId: WC_PROJECT_ID,
      relayUrl: 'wss://relay.walletconnect.com',
      metadata
    },
    themeMode: 'dark'
  });

  let timer;
  try {
    const connectPromise = wallet.connect({
      onUri: (uri) => showWalletConnectQr(uri, walletId)
    });

    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Истёк таймаут подключения (${CONNECT_TIMEOUT_MS / 1000} сек)`)), CONNECT_TIMEOUT_MS);
    });

    const connectResult = await Promise.race([connectPromise, timeoutPromise]);
    const address = connectResult?.address || connectResult?.accounts?.[0] || '';

    if (!validateTronAddress(address)) {
      throw new Error('Не удалось получить корректный TRON-адрес из подключения');
    }

    hideWalletConnectQr();
    state.connectedWallet = wallet;
    state.connectedAddress = address;
    registerWalletListeners(wallet);

    return { wallet, address, chainId: state.connectedChainId };
  } catch (error) {
    try {
      await wallet.disconnect();
    } catch {
      // noop
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWalletSnapshot(address) {
  const tronWeb = createTronWeb(address);
  const usdtContract = await tronWeb.contract(USDT_MIN_ABI, USDT_TRON);
  const headers = TRON_API_KEY ? { 'TRON-PRO-API-KEY': TRON_API_KEY } : undefined;

  const [account, accountResources, bandwidth, trxSun, usdtRaw, insights] = await Promise.all([
    withRetry(() => tronWeb.trx.getAccount(address), 3, 400, 'trx_getAccount'),
    withRetry(() => tronWeb.trx.getAccountResources(address), 3, 400, 'trx_getAccountResources'),
    withRetry(() => tronWeb.trx.getBandwidth(address), 3, 400, 'trx_getBandwidth'),
    withRetry(() => tronWeb.trx.getBalance(address), 3, 400, 'trx_getBalance'),
    withRetry(() => usdtContract.balanceOf(address).call({ from: address }), 3, 400, 'usdt_balanceOf'),
    fetchDetailedWalletInsights({
      address,
      tronWeb,
      apiBase: TRON_FULL_HOST,
      headers
    })
  ]);

  const trx = Number(tronWeb.fromSun(trxSun));
  const usdt = Number(usdtRaw) / 1_000_000;
  const energyLimit = Number(accountResources?.EnergyLimit || 0);
  const energyUsed = Number(accountResources?.EnergyUsed || 0);
  const netLimit = Number(accountResources?.NetLimit || 0);
  const netUsed = Number(accountResources?.NetUsed || 0);
  const createTime = account?.create_time ? new Date(Number(account.create_time)) : null;

  return {
    address,
    trx,
    usdt,
    bandwidth: Number(bandwidth || 0),
    freeEnergy: Math.max(0, energyLimit - energyUsed),
    energyLimit,
    energyUsed,
    netLimit,
    netUsed,
    activationDate: createTime,
    isActivated: Boolean(account?.address),
    activePermissionCount: Array.isArray(account?.active_permission) ? account.active_permission.length : 0,
    ownerPermissionThreshold: Number(account?.owner_permission?.threshold || 1),
    ...insights
  };
}

function buildAssessment(snapshot) {
  const flags = [];
  let risk = 'low';

  if (!snapshot.isActivated) {
    flags.push('Address is not activated on TRON mainnet.');
    risk = 'high';
  }

  if (snapshot.usdt > 0 && snapshot.trx < 5) {
    flags.push('USDT is present while TRX balance is low; outgoing token operations may fail without TRX for fees.');
    if (risk === 'low') risk = 'medium';
  }

  if (snapshot.bandwidth < 300 || snapshot.freeEnergy < 300) {
    flags.push('Low execution resources (bandwidth/energy) detected.');
    if (risk === 'low') risk = 'medium';
  }

  if (snapshot.failRate >= 0.25 && snapshot.tx7d >= 6) {
    flags.push('High ratio of failed recent transactions. Review contract interactions and nonce/fee strategy.');
    if (risk === 'low') risk = 'medium';
  }

  if (snapshot.uniqueCounterparties > 18 && snapshot.tx7d > 22) {
    flags.push('High recent counterparty dispersion. Pattern may require additional behavioral checks.');
    if (risk === 'low') risk = 'medium';
  }

  if (snapshot.activationDate && (Date.now() - snapshot.activationDate.getTime()) < 1000 * 60 * 60 * 24 * 3 && snapshot.tx24h > 12) {
    flags.push('Very new wallet with high first-day activity. Escalate for manual review.');
    risk = 'high';
  }

  if (!flags.length) {
    flags.push('No immediate operational anomalies found in public-chain data.');
  }

  const topTokensLabel = snapshot.topTokensByTransfers.length
    ? snapshot.topTokensByTransfers.map((item) => `${item.symbol} (${item.transfers})`).join(', ')
    : 'No recent TRC20 transfers';

  const resourceItems = [
    `TRX balance: ${formatAmount(snapshot.trx, 'TRX')}`,
    `USDT balance: ${formatAmount(snapshot.usdt, 'USDT')}`,
    `Bandwidth: ${snapshot.bandwidth.toLocaleString('en-US')} | Net used/limit: ${snapshot.netUsed.toLocaleString('en-US')}/${snapshot.netLimit.toLocaleString('en-US')}`,
    `Energy free/limit: ${snapshot.freeEnergy.toLocaleString('en-US')}/${snapshot.energyLimit.toLocaleString('en-US')}`,
    `Transactions: ${snapshot.tx24h} (24h), ${snapshot.tx7d} (7d), failed: ${snapshot.failedTx} (${(snapshot.failRate * 100).toFixed(1)}%)`,
    `Flow mix: incoming ${snapshot.incomingCount}, outgoing ${snapshot.outgoingCount}, unique counterparties ${snapshot.uniqueCounterparties}`,
    `TRC20 activity: ${snapshot.trc20Transfers24h} transfers (24h), ${snapshot.trc20Transfers30} transfers (30 recent events), top tokens: ${topTokensLabel}`,
    `Permissions: active ${snapshot.activePermissionCount}, owner threshold ${snapshot.ownerPermissionThreshold}`,
    snapshot.activationDate ? `Activation date: ${formatDateTime(snapshot.activationDate)}` : 'Activation date unavailable'
  ];

  const analystNote = risk === 'low'
    ? 'Operational profile is stable for frontend review. Continue with backend AML attribution and sanctions checks.'
    : risk === 'medium'
      ? 'Operational indicators suggest elevated review pressure. Validate source-of-funds and transaction intent server-side.'
      : 'High operational risk signals detected. Escalate for manual investigation and restrict sensitive actions until cleared.';

  return { risk, flags, resourceItems, analystNote };
}

function renderAssessment(snapshot, assessment) {
  const result = document.getElementById('result');
  const riskBadge = document.getElementById('riskBadge');
  const riskTitles = {
    low: 'Low review pressure',
    medium: 'Medium review pressure',
    high: 'High review pressure'
  };

  document.getElementById('resultTitle').textContent = riskTitles[assessment.risk];
  document.getElementById('resultAddress').textContent = snapshot.address;
  document.getElementById('trxBal').textContent = formatAmount(snapshot.trx, 'TRX');
  document.getElementById('usdtBal').textContent = formatAmount(snapshot.usdt, 'USDT');
  document.getElementById('activationStatus').textContent = snapshot.isActivated
    ? (snapshot.activationDate ? formatDateTime(snapshot.activationDate) : 'Activated')
    : 'Not activated';
  document.getElementById('analystNote').textContent = assessment.analystNote;
  document.getElementById('checkedAt').textContent = formatDateTime(new Date());

  riskBadge.textContent = riskTitles[assessment.risk];
  riskBadge.className = `risk-pill ${assessment.risk}`;
  document.getElementById('resourceList').innerHTML = assessment.resourceItems.map((item) => `<li>${item}</li>`).join('');
  document.getElementById('flagsList').innerHTML = assessment.flags.map((item) => `<li>${item}</li>`).join('');

  result.classList.remove('hidden');
  result.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function setSessionState() {
  const sessionStatus = document.getElementById('sessionStatus');
  const sessionHint = document.getElementById('sessionHint');
  const useConnectedBtn = document.getElementById('useConnectedBtn');

  if (state.connectedAddress) {
    const walletLabel = getWalletProfile(state.selectedWalletId).label;
    sessionStatus.textContent = `${walletLabel}: ${shorten(state.connectedAddress)}`;
    sessionHint.textContent = 'Wallet connected. You can run deep screening using the connected address.';
    useConnectedBtn.disabled = false;
  } else {
    sessionStatus.textContent = 'No wallet connected';
    sessionHint.textContent = 'Choose wallet provider and connect via WalletConnect (QR or app open).';
    useConnectedBtn.disabled = true;
  }
}

async function runScreening(address) {
  if (!validateTronAddress(address)) {
    throw new Error('Введите корректный TRON-адрес в формате Base58.');
  }
  const snapshot = await fetchWalletSnapshot(address);
  const assessment = buildAssessment(snapshot);
  renderAssessment(snapshot, assessment);
}

function attachTrustWalletLink() {
  const link = document.getElementById('openInTrustWallet');
  if (link) link.href = getOpenInTrustWalletUrl();
}

document.addEventListener('DOMContentLoaded', () => {
  const connectWalletBtn = document.getElementById('connectWalletBtn');
  const useConnectedBtn = document.getElementById('useConnectedBtn');
  const screeningForm = document.getElementById('screeningForm');
  const addressInput = document.getElementById('addressInput');

  attachTrustWalletLink();
  renderWalletSwitcher();
  setSessionState();

  resetWalletConnectState('page_bootstrap').catch((error) => {
    debugLog('DOMContentLoaded', 'Initial WalletConnect cleanup failed', { message: error?.message || String(error) });
  });

  connectWalletBtn?.addEventListener('click', async () => {
    const profile = getWalletProfile(state.selectedWalletId);
    connectWalletBtn.disabled = true;
    connectWalletBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i><span>Connecting ${profile.label}...</span>`;

    try {
      const { address } = await connectWalletTron(state.selectedWalletId);
      addressInput.value = address;
      setSessionState();
    } catch (error) {
      const message = error?.message || String(error);
      debugLog('connectWalletBtn', 'Wallet connection failed', { message });
      alert(`Ошибка подключения: ${message}`);
    } finally {
      connectWalletBtn.disabled = false;
      connectWalletBtn.innerHTML = `<i class="fa-solid fa-wallet"></i><span>Connect ${profile.label}</span>`;
    }
  });

  useConnectedBtn?.addEventListener('click', async () => {
    if (!state.connectedAddress) return;
    addressInput.value = state.connectedAddress;

    try {
      await runScreening(state.connectedAddress);
    } catch (error) {
      const message = error?.message || String(error);
      alert(`Ошибка проверки: ${message}`);
    }
  });

  screeningForm?.addEventListener('submit', async (event) => {
    event.preventDefault();

    try {
      await runScreening(addressInput.value.trim());
    } catch (error) {
      const message = error?.message || String(error);
      alert(`Ошибка проверки: ${message}`);
    }
  });
});
