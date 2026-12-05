import { Controller, Get, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import * as request from 'supertest';
import { configureApplication } from '../src/configure-application';

@Controller('catalog')
class CatalogProbeController {
  @Get()
  list() {
    return { items: [] };
  }
}

describe('API search indexing headers', () => {
  let app: INestApplication<Server>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [CatalogProbeController],
      providers: [
        {
          provide: ConfigService,
          useValue: new ConfigService({
            apiPrefix: 'custom/api',
            corsOrigins: [],
            trustProxy: false,
            swaggerEnabled: false,
          }),
        },
      ],
    }).compile();
    app = module.createNestApplication();
    configureApplication(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves crawlable robots.txt at the host root and marks API JSON as noindex', async () => {
    await request(app.getHttpServer())
      .get('/robots.txt')
      .expect(200)
      .expect('Content-Type', /text\/plain/)
      .expect('User-agent: *\nAllow: /\n');

    await request(app.getHttpServer())
      .get('/custom/api/catalog')
      .expect(200)
      .expect('X-Robots-Tag', 'noindex')
      .expect({ items: [] });
    await request(app.getHttpServer()).get('/custom/api/missing').expect(404).expect('X-Robots-Tag', 'noindex');
    const outsideApi = await request(app.getHttpServer()).get('/custom/api-other').expect(404);
    expect(outsideApi.headers).not.toHaveProperty('x-robots-tag');
  });
});
