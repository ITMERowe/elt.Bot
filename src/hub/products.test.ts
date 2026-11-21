import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { indexProducts, listProducts, productFolder, productMeta, saveProduct } from './products';

// Shaped like Yapp's product detail (the Blanc product of this account, trimmed).
const detail = (sales: number) => ({
  uuid: 'f727985a-c921-438c-807f-faadd81d7fa2', title: '[Spicy] Blanc &amp; Co', description: 'Blanc Fortune Express', privateDescription: '30 photos&#x20;',
  shortUrl: 'EZMJnZN_Kx', price: 380000, isSetDiscount: true, discount: 280000, discountType: 'flat', isLimitProductSales: true, limitProductSales: 20, slotsSold: 13,
  productViewCounter: 1305, productPurchaseCounter: sales, productRevenue: sales * 100000, status: 'active', productType: 'digital_download',
  createdAt: '2026-10-07T11:31:42.2Z', updatedAt: '2026-11-21T04:19:03Z', thumbnailImage: 'https://asset.yapp.ink/x/files/9be6.jpeg?Expires=1&Signature=2',
  productImages: [], productFiles: [], embedLinks: [{ url: 'https://drive.google.com/drive/folders/abc', label: 'Click here!' }],
  buyerEmail: 'secret@example.com'
});

const meta = productMeta(detail(13));
assert.strictEqual(meta.title, '[Spicy] Blanc & Co'); // entities decoded
assert.strictEqual(meta.privateDescription, '30 photos'); // numeric entity decoded, trimmed
assert.strictEqual(meta.salePrice, 100000); // 380000 less a flat 280000
assert.strictEqual(meta.limit, 20);
assert.strictEqual(meta.url, 'https://yapp.ink/s/EZMJnZN_Kx');
assert.deepStrictEqual(meta.links, [{ label: 'Click here!', url: 'https://drive.google.com/drive/folders/abc' }]);
assert.strictEqual(productFolder(meta), '2026-10-07-spicy-blanc-co-f727985a');
assert.strictEqual(productMeta({ ...detail(1), discountType: 'percentage', discount: 25 }).salePrice, 285000);
assert.strictEqual(productMeta({ ...detail(1), isSetDiscount: false }).salePrice, 380000);
assert.ok(!JSON.stringify(meta).includes('secret@example.com')); // buyer details are never kept

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-products-'));
  const downloads: string[] = [];
  const download = async (url: string, dest: string) => { downloads.push(url); fs.writeFileSync(dest, 'x'); };
  const known = indexProducts(dir);

  assert.deepStrictEqual(await saveProduct(dir, known, detail(13), download), { result: 'added', failed: 0 });
  assert.strictEqual(downloads.length, 1); // the thumbnail
  const folder = fs.readdirSync(dir)[0];
  assert.ok(fs.existsSync(path.join(dir, folder, 'thumbnail.jpeg')));
  assert.ok(fs.readFileSync(path.join(dir, folder, 'product.md'), 'utf8').includes('https://drive.google.com/drive/folders/abc'));

  const again = indexProducts(dir);
  assert.deepStrictEqual(await saveProduct(dir, again, detail(13), download), { result: 'skipped', failed: 0 });
  assert.strictEqual(downloads.length, 1); // nothing downloaded twice
  assert.strictEqual((await saveProduct(dir, again, detail(14), download)).result, 'updated'); // new sale refreshes the details
  assert.strictEqual(fs.readdirSync(dir).length, 1);
  assert.strictEqual(listProducts(dir)[0].sales, 14);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('products tests passed');
})().catch(error => { console.error(error); process.exit(1); });
