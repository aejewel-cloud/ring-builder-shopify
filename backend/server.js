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
const ASSET_BASE = 'https://webassets.s3.us-east-1.amazonaws.com';
const API_KEY = process.env.DIAMOND_PORT_API_KEY;
const PORT = process.env.PORT || 8787;

let cachedToken = null;
let tokenCreatedAt = 0;

async function getDiamondPortToken() {
  const now = Date.now();

  if (cachedToken && now - tokenCreatedAt < 1000 * 60 * 25) {
    return cachedToken;
  }

  if (!API_KEY) {
    throw new Error('Missing DIAMOND_PORT_API_KEY in .env');
  }

  const response = await fetch(`${BASE}/login?apikey=${encodeURIComponent(API_KEY)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });

  const data = await response.json();

  if (!response.ok || !data.token) {
    throw new Error(data.message || 'Diamond Port login failed');
  }

  cachedToken = data.token;
  tokenCreatedAt = now;
  return cachedToken;
}

function pickImages(product) {
  return [product.image1, product.image2, product.image3, product.image4, product.image5]
    .filter(Boolean)
    .map((url) => String(url));
}

function proxyImageUrl(url) {
  if (!url) return '';
  return `http://localhost:${PORT}/api/image-proxy?url=${encodeURIComponent(url)}`;
}

function normaliseProduct(product) {
  const images = pickImages(product);
  const title = product.product_title || product.title || product.name || 'Diamond Collection Product';

  return {
    id: product.product_id || product.id || product.item_code || title,
    itemCode: product.item_code || '',
    title,
    price: Number(product.final_price || product.price || 0),
    currency: product.currency || 'USD',
    metalType: product.metal_type || '',
    metalStamp: product.metal_stamp || '',
    metal: [product.metal_stamp, product.metal_type].filter(Boolean).join(' '),
    slug: product.slug || '',
    category: product.category_name || product.category || '',
    video: product.video || '',
    image: images[0] || '',
    originalImage: images[0] || '',
    images,
    raw: product
  };
}

function extractProducts(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.products)) return payload.products;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.data)) return payload.data.data;
  if (Array.isArray(payload?.data?.data?.data)) return payload.data.data.data;
  return [];
}

app.get('/', (req, res) => {
  res.json({ ok: true, message: `Kaedesigns backend running on port ${PORT}` });
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, hasApiKey: Boolean(API_KEY), port: PORT });
});

app.get('/api/diamondport/login', async (req, res) => {
  try {
    const token = await getDiamondPortToken();
    res.json({ ok: true, hasToken: Boolean(token) });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

app.get('/api/jewellery/categories', async (req, res) => {
  try {
    const token = await getDiamondPortToken();
    const response = await fetch(`${BASE}/get-jewellery-category`, {
      method: 'POST',
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }
    });
    const data = await response.json();
    res.json({ ok: response.ok, status: response.status, data });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

async function getJewelleryProducts(categorySlug, metalType = '', settingType = '') {
  const token = await getDiamondPortToken();
  const form = new FormData();
  form.append('category_slug', categorySlug || 'Solitaire-Engagement-Rings');
  form.append('metal_type', metalType || '');
  form.append('setting_type', settingType || '');

  const response = await fetch(`${BASE}/get-jewellery-product`, {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    body: form
  });

  const data = await response.json();
  const rawProducts = extractProducts(data);
  const products = rawProducts.map(normaliseProduct);

  return { response, data, products };
}

app.get('/api/jewellery/products', async (req, res) => {
  try {
    const categorySlug = req.query.category_slug || 'Solitaire-Engagement-Rings';
    const metalType = req.query.metal_type || '';
    const settingType = req.query.setting_type || '';
    const { response, data, products } = await getJewelleryProducts(categorySlug, metalType, settingType);

    res.json({
      ok: response.ok,
      status: response.status,
      category_slug: categorySlug,
      count: products.length,
      products,
      data
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message, products: [] });
  }
});

app.post('/api/jewellery/products', upload.none(), async (req, res) => {
  try {
    const categorySlug = req.body.category_slug || 'Solitaire-Engagement-Rings';
    const metalType = req.body.metal_type || '';
    const settingType = req.body.setting_type || '';
    const { response, data, products } = await getJewelleryProducts(categorySlug, metalType, settingType);

    res.json({
      ok: response.ok,
      status: response.status,
      category_slug: categorySlug,
      count: products.length,
      products,
      data
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message, products: [] });
  }
});

// Main image proxy. Usage:
// http://localhost:8787/api/image-proxy?url=https%3A%2F%2Fwebassets.s3...
app.get('/api/image-proxy', async (req, res) => {
  try {
    const imageUrl = req.query.url;
    if (!imageUrl) {
      return res.status(400).send('Missing image url');
    }

    const response = await fetch(imageUrl);
    if (!response.ok) {
      return res.status(response.status).send(`Image fetch failed: ${response.status}`);
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg';
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buffer);
  } catch (error) {
    res.status(500).send(error.message);
  }
});

// Convenience route for direct filename testing.
// http://localhost:8787/api/image/SJR604910V-Y-1.jpg
app.get('/api/image/:filename', async (req, res) => {
  try {
    const filename = req.params.filename;
    const imageUrl = `${ASSET_BASE}/images/zoom/${encodeURIComponent(filename)}`;

    const response = await fetch(imageUrl);
    if (!response.ok) {
      return res.status(response.status).send(`Image fetch failed: ${response.status}`);
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg';
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buffer);
  } catch (error) {
    res.status(500).send(error.message);
  }
});

app.get('/api/diamonds/search', async (req, res) => {
  res.json({ ok: true, message: 'Diamond search endpoint placeholder.', results: [] });
});

app.listen(PORT, () => {
  console.log(`Kaedesigns Diamond Port backend running on http://localhost:${PORT}`);
});
