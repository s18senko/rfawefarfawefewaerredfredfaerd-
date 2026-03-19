const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const ONE_WEEK_MS = 7 * ONE_DAY_MS;

function pickCounterparty(tx, targetAddress) {
  const owner = tx?.raw_data?.contract?.[0]?.parameter?.value?.owner_address;
  const to = tx?.raw_data?.contract?.[0]?.parameter?.value?.to_address;
  if (!owner && !to) return null;

  if (owner && owner === targetAddress && to) return to;
  if (to && to === targetAddress && owner) return owner;
  return owner || to || null;
}

export async function fetchDetailedWalletInsights({ address, tronWeb, apiBase, headers = {} }) {
  const [txResponse, trc20Response] = await Promise.all([
    fetch(`${apiBase}/v1/accounts/${address}/transactions?limit=30&only_confirmed=true&order_by=block_timestamp,desc`, {
      headers
    }),
    fetch(`${apiBase}/v1/accounts/${address}/transactions/trc20?limit=30&only_confirmed=true&order_by=block_timestamp,desc`, {
      headers
    })
  ]);

  const txPayload = txResponse.ok ? await txResponse.json() : { data: [] };
  const trc20Payload = trc20Response.ok ? await trc20Response.json() : { data: [] };

  const now = Date.now();
  const txList = Array.isArray(txPayload?.data) ? txPayload.data : [];
  const trc20List = Array.isArray(trc20Payload?.data) ? trc20Payload.data : [];

  let tx24h = 0;
  let tx7d = 0;
  let failedTx = 0;
  let feeSumSun = 0;
  let txWithFee = 0;
  let incomingCount = 0;
  let outgoingCount = 0;

  const counterparties = new Set();

  txList.forEach((tx) => {
    const ts = Number(tx?.block_timestamp || 0);
    const age = now - ts;
    if (age <= ONE_DAY_MS) tx24h += 1;
    if (age <= ONE_WEEK_MS) tx7d += 1;

    if (tx?.ret?.[0]?.contractRet && tx.ret[0].contractRet !== 'SUCCESS') failedTx += 1;

    const fee = Number(tx?.cost?.fee || 0);
    if (fee > 0) {
      feeSumSun += fee;
      txWithFee += 1;
    }

    const decodedOwner = tx?.raw_data?.contract?.[0]?.parameter?.value?.owner_address
      ? tronWeb.address.fromHex(tx.raw_data.contract[0].parameter.value.owner_address)
      : null;
    const decodedTo = tx?.raw_data?.contract?.[0]?.parameter?.value?.to_address
      ? tronWeb.address.fromHex(tx.raw_data.contract[0].parameter.value.to_address)
      : null;

    if (decodedOwner === address) outgoingCount += 1;
    if (decodedTo === address) incomingCount += 1;

    const counterparty = pickCounterparty({
      raw_data: {
        contract: [{
          parameter: {
            value: {
              owner_address: decodedOwner,
              to_address: decodedTo
            }
          }
        }]
      }
    }, address);

    if (counterparty && counterparty !== address) counterparties.add(counterparty);
  });

  const tokenActivityMap = new Map();
  let trc20Transfers24h = 0;
  trc20List.forEach((event) => {
    const ts = Number(event?.block_timestamp || 0);
    if (now - ts <= ONE_DAY_MS) trc20Transfers24h += 1;

    const symbol = event?.token_info?.symbol || 'UNKNOWN';
    tokenActivityMap.set(symbol, (tokenActivityMap.get(symbol) || 0) + 1);
  });

  const topTokensByTransfers = [...tokenActivityMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([symbol, transfers]) => ({ symbol, transfers }));

  return {
    tx24h,
    tx7d,
    failedTx,
    failRate: txList.length ? failedTx / txList.length : 0,
    avgFeeTrx: txWithFee ? Number(tronWeb.fromSun(Math.round(feeSumSun / txWithFee))) : 0,
    incomingCount,
    outgoingCount,
    uniqueCounterparties: counterparties.size,
    trc20Transfers24h,
    trc20Transfers30: trc20List.length,
    topTokensByTransfers
  };
}
