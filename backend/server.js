import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import fetch, { FormData } from 'node-fetch';

const app = express();
const upload = multer();

app.use(cors());
app.use(express.json());

const BASE = 'https://integrations.thediamondport.com/feed';
const API_KEY = process.env.DIAMOND_PORT_API_KEY;
const PORT = process.env.PORT || 8787;

let cachedToken = null;
let tokenCreatedAt = 0;

function mockSvg(title, metal = 'White Gold') {
  const gold = metal.toLowerCase().includes('yellow') ? '#d6a640' : metal.toLowerCase().includes('rose') ? '#c88373' : '#dfe3e6';
  const text = encodeURIComponent(title.replace(/Lab Grown Diamond/gi, '').replace(/Ring/gi, '').trim());
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 900 700'><rect width='900' height='700' fill='#f7f7f7'/><ellipse cx='450' cy='455' rx='210' ry='135' fill='none' stroke='${gold}' stroke-width='36'/><path d='M360 375 C410 315 490 315 540 375' fill='none' stroke='${gold}' stroke-width='34' stroke-linecap='round'/><polygon points='450,135 548,245 495,355 405,355 352,245' fill='#e8f4ff' stroke='#bdd4e8' stroke-width='16'/><path d='M352 245h196M405 355l45-220 45 220' stroke='#bdd4e8' stroke-width='8' fill='none'/><text x='450' y='620' text-anchor='middle' font-family='Arial' font-size='34' fill='#073763'>${text}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function mockProducts(categorySlug = 'Solitaire-Engagement-Rings') {
  const base = [
    ['SJR604910V-W', '14K White Gold Lab Grown Diamond Solitaire Ring', 584.93, '14K', 'White Gold'],
    ['SJR604910V-Y', '14K Yellow Gold Lab Grown Diamond Solitaire Ring', 584.93, '14K', 'Yellow Gold'],
    ['SJR604910V-R', '14K Rose Gold Lab Grown Diamond Solitaire Ring', 584.93, '14K', 'Rose Gold'],
    ['SJR604910V-18W', '18K White Gold Lab Grown Diamond Solitaire Ring', 725.56, '18K', 'White Gold'],
    ['SJR610-HALO-W', '14K White Gold Hidden Halo Diamond Ring', 799.00, '14K', 'White Gold'],
    ['SJR611-HALO-Y', '18K Yellow Gold Diamond Halo Ring', 899.00, '18K', 'Yellow Gold'],
    ['SJR612-OVAL-W', '14K White Gold Oval Solitaire Ring', 649.00, '14K', 'White Gold'],
    ['SJR613-3ST-W', '18K White Gold Three Stone Diamond Ring', 1199.00, '18K', 'White Gold'],
    ['SJR614-CAT-R', '14K Rose Gold Cathedral Diamond Ring', 699.00, '14K', 'Rose Gold'],
    ['SJR615-BEZ-W', 'Platinum Bezel Set Diamond Ring', 1299.00, 'PT950', 'Platinum'],
    ['SJR616-VIN-Y', '18K Yellow Gold Vintage Diamond Ring', 1099.00, '18K', 'Yellow Gold'],
    ['SJR617-PAVE-W', '14K White Gold Pavé Solitaire Ring', 849.00, '14K', 'White Gold']
  ];
  return base.map(([id, title, price, stamp, type]) => {
    const img = mockSvg(title, type);
    return {
      id, itemCode: id, title, price, currency: 'USD', metalType: type, metalStamp: stamp,
      metal: `${stamp} ${type}`, slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      category: categorySlug, video: '', image: img, originalImage: img, images: [img, mockSvg(title + ' Side', type), mockSvg(title + ' Hand', type)],
      raw: { product_title: title, final_price: price, metal_stamp: stamp, metal_type: type }
    };
  });
}

const mockCategories = [
  { name: 'All Engagement Rings', slug: 'Solitaire-Engagement-Rings' },
  { name: 'Solitaire', slug: 'Solitaire-Engagement-Rings' },
  { name: 'Hidden Halo', slug: 'Hidden-Halo-Engagement-Rings' },
  { name: 'Halo', slug: 'Halo-Engagement-Rings' },
  { name: 'Three Stone', slug: 'Three-Stone-Engagement-Rings' },
  { name: 'Cathedral', slug: 'Cathedral-Engagement-Rings' },
  { name: 'Bezel', slug: 'Bezel-Engagement-Rings' },
  { name: 'Vintage', slug: 'Vintage-Engagement-Rings' }
];

async function getDiamondPortToken() {
  const now = Date.now();
  if (cachedToken && now - tokenCreatedAt < 1000 * 60 * 25) return cachedToken;
  if (!API_KEY) throw new Error('Missing DIAMOND_PORT_API_KEY in .env');

  const response = await fetch(`${BASE}/login?apikey=${encodeURIComponent(API_KEY)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`Diamond Port returned non-JSON login response (${response.status}): ${text.slice(0, 160)}`); }
  if (!response.ok || !data.token) throw new Error(data.message || `Diamond Port login failed (${response.status})`);
  cachedToken = data.token; tokenCreatedAt = now; return cachedToken;
}

function pickImages(product) { return [product.image1, product.image2, product.image3, product.image4, product.image5].filter(Boolean).map(String); }
function normaliseProduct(product) {
  const images = pickImages(product);
  const title = product.product_title || product.title || product.name || 'Diamond Collection Product';
  return {
    id: product.product_id || product.id || product.item_code || title,
    itemCode: product.item_code || '', title, price: Number(product.final_price || product.price || 0), currency: product.currency || 'USD',
    metalType: product.metal_type || '', metalStamp: product.metal_stamp || '', metal: [product.metal_stamp, product.metal_type].filter(Boolean).join(' '),
    slug: product.slug || '', category: product.category_name || product.category || '', video: product.video || '', image: images[0] || '', originalImage: images[0] || '', images, raw: product
  };
}
function extractProducts(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.products)) return payload.products;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.data?.data)) return payload.data.data.data;
  if (Array.isArray(payload?.data?.data)) return payload.data.data;
  return [];
}

app.get('/', (req, res) => res.json({ ok: true, message: `Kaedesigns backend running on port ${PORT}`, mode: 'localhost/mock-ready' }));
app.get('/api/health', (req, res) => res.json({ ok: true, hasApiKey: Boolean(API_KEY), port: PORT, mockReady: true }));

app.get('/api/diamondport/login', async (req, res) => {
  try { const token = await getDiamondPortToken(); res.json({ ok: true, hasToken: Boolean(token) }); }
  catch (error) { res.status(500).json({ ok: false, error: error.message }); }
});

app.get('/api/jewellery/categories', async (req, res) => {
  if (req.query.mock === '1') return res.json({ ok: true, source: 'mock', categories: mockCategories, data: mockCategories });
  try {
    const token = await getDiamondPortToken();
    const response = await fetch(`${BASE}/get-jewellery-category`, { method: 'POST', headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
    const data = await response.json();
    res.json({ ok: response.ok, status: response.status, source: 'diamondport', data });
  } catch (error) {
    res.json({ ok: true, source: 'mock-fallback', warning: error.message, categories: mockCategories, data: mockCategories });
  }
});

async function getJewelleryProducts(categorySlug, metalType = '', settingType = '') {
  const token = await getDiamondPortToken();
  const form = new FormData();
  form.append('category_slug', categorySlug || 'Solitaire-Engagement-Rings');
  form.append('metal_type', metalType || ''); form.append('setting_type', settingType || '');
  const response = await fetch(`${BASE}/get-jewellery-product`, { method: 'POST', headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, body: form });
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { throw new Error(`Diamond Port returned non-JSON product response (${response.status}): ${text.slice(0,160)}`); }
  const rawProducts = extractProducts(data);
  return { response, data, products: rawProducts.map(normaliseProduct) };
}

app.get('/api/jewellery/products', async (req, res) => {
  const categorySlug = req.query.category_slug || 'Solitaire-Engagement-Rings';
  if (req.query.mock === '1') return res.json({ ok: true, status: 200, source: 'mock', category_slug: categorySlug, count: mockProducts(categorySlug).length, products: mockProducts(categorySlug) });
  try {
    const { response, data, products } = await getJewelleryProducts(categorySlug, req.query.metal_type || '', req.query.setting_type || '');
    res.json({ ok: response.ok, status: response.status, source: 'diamondport', category_slug: categorySlug, count: products.length, products, data });
  } catch (error) {
    const products = mockProducts(categorySlug);
    res.json({ ok: true, status: 200, source: 'mock-fallback', warning: error.message, category_slug: categorySlug, count: products.length, products });
  }
});

app.post('/api/jewellery/products', upload.none(), async (req, res) => {
  const categorySlug = req.body.category_slug || 'Solitaire-Engagement-Rings';
  const products = mockProducts(categorySlug);
  res.json({ ok: true, status: 200, source: 'mock', category_slug: categorySlug, count: products.length, products });
});

app.get('/api/diamonds/search', (req, res) => {
  const diamonds = [
    { id:'LD1001', shape:'Round', carat:1.00, colour:'F', clarity:'VS1', cut:'Excellent', price:2890, cert:'IGI' },
    { id:'LD1002', shape:'Oval', carat:1.20, colour:'E', clarity:'VS2', cut:'Excellent', price:3550, cert:'IGI' },
    { id:'LD1003', shape:'Pear', carat:1.01, colour:'D', clarity:'VS1', cut:'Very Good', price:3180, cert:'GIA' },
    { id:'LD1004', shape:'Emerald', carat:1.50, colour:'G', clarity:'VVS2', cut:'Excellent', price:5220, cert:'IGI' }
  ];
  res.json({ ok: true, source: 'mock', results: diamonds });
});

app.listen(PORT, () => console.log(`Kaedesigns Diamond Port backend running on http://localhost:${PORT}`));
