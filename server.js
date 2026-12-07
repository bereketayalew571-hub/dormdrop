const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'orders-data.json');

app.use(express.json({ limit: '35mb' }));
app.use(express.urlencoded({ extended: true, limit: '35mb' }));
app.use(express.static(__dirname));

function createDefaultStore() {
  return {
    orders: [],
    history: []
  };
}

function readStore() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      const initial = createDefaultStore();
      fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    if (!raw || !raw.trim()) {
      const initial = createDefaultStore();
      fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return { orders: parsed, history: [] };
    }
    return {
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      history: Array.isArray(parsed.history) ? parsed.history : []
    };
  } catch (err) {
    console.error('Error reading store:', err);
    return createDefaultStore();
  }
}

function writeStore(store) {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.error('Error writing store:', err);
  }
}

function generateOrderId(existingOrders) {
  const existingIds = new Set(existingOrders.map(o => o.id));
  let code = '';
  let attempts = 0;
  do {
    const num = Math.floor(1000 + Math.random() * 9000);
    code = `DD-${num}`;
    attempts += 1;
  } while (existingIds.has(code) && attempts < 100);
  return code;
}

function computeApprovedTotals(orders) {
  const approvedOrders = orders.filter(o => o.status === 'APPROVED');
  const totalProductPrice = approvedOrders.reduce((sum, o) => sum + (Number(o.productPrice) || 0), 0);
  const totalDeliveryFee = approvedOrders.reduce((sum, o) => sum + (Number(o.deliveryFee) || 0), 0);
  return {
    approvedCount: approvedOrders.length,
    totalProductPrice,
    totalDeliveryFee,
    grandTotal: totalProductPrice + totalDeliveryFee
  };
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'DormDrop', timestamp: new Date().toISOString() });
});

app.get('/api/orders', (req, res) => {
  const store = readStore();
  const totals = computeApprovedTotals(store.orders);
  res.json({
    orders: store.orders,
    history: store.history,
    totals
  });
});

app.get('/api/orders/:id', (req, res) => {
  const store = readStore();
  const orderId = String(req.params.id || '').trim().toUpperCase();
  const order = store.orders.find(o => String(o.id).toUpperCase() === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: 'Order not found' });
  }
  return res.json({ ok: true, order });
});

app.post('/api/orders', (req, res) => {
  const { name, phone, dorm, block, items } = req.body || {};
  if (!name || !phone || !dorm || !block || !items) {
    return res.status(400).json({ ok: false, error: 'All order fields are required' });
  }

  const store = readStore();
  const newOrder = {
    id: generateOrderId(store.orders),
    name: String(name).trim(),
    phone: String(phone).trim(),
    dorm: String(dorm).trim(),
    block: String(block).trim(),
    items: String(items).trim(),
    status: 'WAITING_PRICE',
    productPrice: null,
    deliveryFee: null,
    totalPrice: null,
    paymentMethod: null,
    paidAmount: null,
    receiptDataUrl: null,
    receiptName: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  store.orders.unshift(newOrder);
  writeStore(store);

  return res.status(201).json({ ok: true, order: newOrder });
});

app.post('/api/orders/:id/price', (req, res) => {
  const store = readStore();
  const orderId = String(req.params.id || '').trim().toUpperCase();
  const order = store.orders.find(o => String(o.id).toUpperCase() === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: 'Order not found' });
  }

  const productPrice = Number(req.body.productPrice);
  const deliveryFee = Number(req.body.deliveryFee);

  if (Number.isNaN(productPrice) || productPrice < 0 || Number.isNaN(deliveryFee) || deliveryFee < 0) {
    return res.status(400).json({ ok: false, error: 'Valid productPrice and deliveryFee are required' });
  }

  order.productPrice = productPrice;
  order.deliveryFee = deliveryFee;
  order.totalPrice = productPrice + deliveryFee;
  if (order.status === 'WAITING_PRICE') {
    order.status = 'WAITING_PAYMENT';
  }
  order.updatedAt = new Date().toISOString();

  writeStore(store);
  return res.json({ ok: true, order });
});

app.post('/api/orders/:id/pay', (req, res) => {
  const store = readStore();
  const orderId = String(req.params.id || '').trim().toUpperCase();
  const order = store.orders.find(o => String(o.id).toUpperCase() === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: 'Order not found' });
  }

  const { paymentMethod, paidAmount, receiptDataUrl, receiptName } = req.body || {};
  const amountNum = Number(paidAmount);

  if (!paymentMethod || Number.isNaN(amountNum) || amountNum <= 0 || !receiptDataUrl) {
    return res.status(400).json({ ok: false, error: 'Payment method, amount, and receipt are required' });
  }

  order.paymentMethod = String(paymentMethod).trim();
  order.paidAmount = amountNum;
  order.receiptDataUrl = String(receiptDataUrl);
  order.receiptName = receiptName ? String(receiptName) : 'receipt.jpg';
  order.status = 'PENDING_APPROVAL';
  order.updatedAt = new Date().toISOString();

  writeStore(store);
  return res.json({ ok: true, order });
});

app.post('/api/orders/:id/status', (req, res) => {
  const store = readStore();
  const orderId = String(req.params.id || '').trim().toUpperCase();
  const order = store.orders.find(o => String(o.id).toUpperCase() === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: 'Order not found' });
  }

  const nextStatus = String(req.body.status || '').trim().toUpperCase();
  const allowedStatuses = ['WAITING_PRICE', 'WAITING_PAYMENT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'UNAVAILABLE'];

  if (!allowedStatuses.includes(nextStatus)) {
    return res.status(400).json({ ok: false, error: 'Invalid status value' });
  }

  if (order.status === 'APPROVED' && nextStatus === 'REJECTED') {
    return res.status(400).json({
      ok: false,
      error: 'Approved orders cannot be rejected.'
    });
  }

  order.status = nextStatus;
  order.updatedAt = new Date().toISOString();

  writeStore(store);
  return res.json({ ok: true, order, totals: computeApprovedTotals(store.orders) });
});

app.post('/api/sample-orders', (req, res) => {
  const store = readStore();
  const samples = [
    {
      name: 'Selamawit Kebede',
      phone: '0911223344',
      dorm: 'Dorm 204',
      block: 'Block 08',
      items: '2x Bottled Water (1L), 1x Bread, 3x Eggs',
      productPrice: 140,
      deliveryFee: 25
    },
    {
      name: 'Dawit Tesfaye',
      phone: '0922334455',
      dorm: 'Dorm 112',
      block: 'Block 15',
      items: '1x Milk, 2x Biscuits, 1x Soap',
      productPrice: 185,
      deliveryFee: 25
    }
  ];

  const created = samples.map(s => {
    const order = {
      id: generateOrderId(store.orders),
      name: s.name,
      phone: s.phone,
      dorm: s.dorm,
      block: s.block,
      items: s.items,
      status: 'WAITING_PAYMENT',
      productPrice: s.productPrice,
      deliveryFee: s.deliveryFee,
      totalPrice: s.productPrice + s.deliveryFee,
      paymentMethod: null,
      paidAmount: null,
      receiptDataUrl: null,
      receiptName: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    store.orders.unshift(order);
    return order;
  });

  writeStore(store);
  return res.json({ ok: true, created, orders: store.orders, totals: computeApprovedTotals(store.orders) });
});

app.post('/api/reset-day', (req, res) => {
  const store = readStore();
  const totals = computeApprovedTotals(store.orders);
  store.history.unshift({
    settledAt: new Date().toISOString(),
    ...totals
  });
  store.orders = [];
  writeStore(store);
  res.json({
    ok: true,
    settledTotals: totals,
    orders: store.orders,
    history: store.history
  });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`DormDrop server running at http://localhost:${PORT}`);
});