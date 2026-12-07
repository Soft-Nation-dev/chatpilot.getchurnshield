import { trustedOutboundMedia } from './trusted-media';

describe('trusted outbound media', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://media.example.test';
    process.env.PUBLIC_BASE_URL = 'https://api.example.test';
  });
  afterEach(() => { process.env = { ...saved }; });
  it('accepts company assets on configured origins', () => {
    expect(trustedOutboundMedia('https://media.example.test/media/companies/7/house.jpg').hostname).toBe('media.example.test');
    expect(trustedOutboundMedia('https://api.example.test/uploads/company-assets/7/house.jpg').hostname).toBe('api.example.test');
  });
  it('rejects external and unrelated paths', () => {
    expect(() => trustedOutboundMedia('https://untrusted.example.test/media/companies/7/house.jpg')).toThrow();
    expect(() => trustedOutboundMedia('https://media.example.test/other')).toThrow();
  });
});
