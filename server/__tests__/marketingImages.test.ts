import assert from 'node:assert/strict';
import { test } from 'node:test';
import { marketingImageRequestSchema } from '../lib/marketing/apiTypes.ts';
import { imageModelCapabilities } from '../lib/marketing/imageProviders.ts';

const baseRequest = {
  organizationId: 'org_alpha',
  provider: 'openai' as const,
  model: 'gpt-image-2.6-sunburst',
  operation: 'generate' as const,
  prompt: 'A product photo on a clean studio background',
  aspectRatio: '1:1' as const,
  resolution: '2K' as const,
  outputFormat: 'png' as const,
  variationCount: 2,
  referenceImages: [],
};

test('image requests validate provider format, variation count, and edit references', () => {
  assert.equal(marketingImageRequestSchema.safeParse(baseRequest).success, true);
  assert.equal(marketingImageRequestSchema.safeParse({...baseRequest, provider:'gemini', outputFormat:'webp'}).success, false);
  assert.equal(marketingImageRequestSchema.safeParse({...baseRequest, variationCount:5}).success, false);
  assert.equal(marketingImageRequestSchema.safeParse({...baseRequest, operation:'edit'}).success, false);
  assert.equal(marketingImageRequestSchema.safeParse({...baseRequest, operation:'edit', referenceImages:[{fileName:'ref.png',mimeType:'image/png',base64Data:'aGVsbG8='}]}).success, true);
});

test('provider capabilities expose different output formats and image capabilities', () => {
  const models = imageModelCapabilities();
  const openai = models.find(model=>model.provider==='openai');
  const gemini = models.find(model=>model.provider==='gemini');
  assert.ok(openai?.supportsTextToImage && openai.supportsImageToImage);
  assert.ok(openai?.outputFormats.includes('webp'));
  assert.ok(gemini?.supportsTextToImage && gemini.supportsImageToImage);
  assert.deepEqual(gemini?.outputFormats, ['png','jpeg']);
  assert.equal(gemini?.supportsNativeVariations, false);
});
