import { fixedClock } from './fixtures/rental.fixture';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import * as ts from 'typescript';
import type { AuditPort } from '../src/modules/audit/domain/audit.port';
import type { CurrentUser } from '../src/common/types/current-user';
import { paginateMeta } from '../src/common/types/pagination';
import { CreateRentalOrderReqDto } from '../src/modules/rentals/api/admin/dto/rental-creation.dto';
import { RentalListQueryDto } from '../src/modules/rentals/api/admin/dto/rental-order.dto';
import { RentalCalendarQueryDto } from '../src/modules/rentals/api/admin/dto/rental-calendar.dto';
import {
  toCreateRentalOrderInput,
  toRentalListQuery,
} from '../src/modules/rentals/api/rental.mapper';
import { RentalCreationService } from '../src/modules/rentals/application/rental-creation.service';
import { RentalReadService } from '../src/modules/rentals/application/rental-read.service';
import { ReportService } from '../src/modules/reports/application/report.service';
import type { ReportRepository } from '../src/modules/reports/domain/report.repository';
import { toPerformanceQuery } from '../src/modules/reports/api/report.mapper';
import { PerformanceQueryDto } from '../src/modules/reports/api/report.dto';
import { rentalServicePorts } from './fixtures/rental-ports.fixture';
import { rentalPolicies } from './fixtures/rental-policy.fixture';

const user: CurrentUser = {
  userId: 'user',
  memberId: 'member',
  shopId: 'shop',
  email: null,
  fullName: 'Admin',
  permissions: [],
};
function rentalCreationService(ports: ReturnType<typeof rentalServicePorts>) {
  return new RentalCreationService(
    ports.creation,
    ports.creationValidator,
    ports.availability,
    audit(),
    fixedClock,
    rentalPolicies,
  );
}
const audit = (): AuditPort => ({ log: () => Promise.resolve() });

describe('transport to application contracts', () => {
  const request = () =>
    plainToInstance(CreateRentalOrderReqDto, {
      customerId: 'customer',
      rentalStartAt: '2026-09-12T10:00:00+07:00',
      rentalEndAt: '2026-09-13T10:00:00+07:00',
      items: [{ variantId: 'variant', quantity: 1 }],
      delivery: { method: 'CUSTOMER_PICKUP' },
    });

  it('maps nested DTO instances to plain inputs without changing defaults or idempotency bytes', () => {
    const dto = request();
    const input = toCreateRentalOrderInput(dto);
    expect(Object.getPrototypeOf(input)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(input.items[0])).toBe(Object.prototype);
    expect(Object.getPrototypeOf(input.delivery)).toBe(Object.prototype);
    expect(input).not.toBe(dto);
    expect(input.items).not.toBe(dto.items);
    expect(JSON.stringify(input)).toBe(JSON.stringify(dto));
    expect(input.charges).toEqual([]);
    expect(input.discountTotal).toBe(0);
    expect(input.delivery?.shippingFee).toBe(0);
  });

  it('preserves validated query defaults, offset timestamps and shop scope', async () => {
    const ports = rentalServicePorts();
    const result = { items: [], meta: paginateMeta(2, 20, 0) };
    ports.orderReader.list.mockResolvedValue(result);
    const query = plainToInstance(RentalListQueryDto, {
      page: '2',
      from: '2026-09-12T10:00:00+07:00',
    });
    const service = new RentalReadService(ports.orderReader);
    expect(await service.list(user, toRentalListQuery(query))).toBe(result);
    expect(ports.orderReader.list.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        shopId: 'shop',
        page: 2,
        limit: 20,
        from: new Date('2026-09-12T03:00:00Z'),
        until: undefined,
      }),
    );
  });

  it('reads the entire 42-day calendar using the authenticated shop and offset instants', async () => {
    const ports = rentalServicePorts();
    ports.orderReader.listCalendar.mockResolvedValue([]);
    const service = new RentalReadService(ports.orderReader);
    await expect(
      service.listCalendar(user, '2026-11-30T00:00:00+07:00', '2027-01-11T00:00:00+07:00'),
    ).resolves.toEqual([]);
    expect(ports.orderReader.listCalendar.mock.calls).toEqual([
      [
        {
          shopId: user.shopId,
          from: new Date('2026-11-29T17:00:00Z'),
          until: new Date('2027-01-10T17:00:00Z'),
        },
      ],
    ]);
    expect(() =>
      service.listCalendar(user, '2026-11-30T00:00:00+07:00', '2027-01-12T00:00:00+07:00'),
    ).toThrow('tối đa 42 ngày');
    expect(ports.orderReader.listCalendar.mock.calls).toHaveLength(1);
  });

  it('requires an explicit timezone on both calendar bounds', () => {
    const query = plainToInstance(RentalCalendarQueryDto, {
      from: '2026-11-30T00:00:00',
      until: '2027-01-11T00:00:00+07:00',
    });
    expect(validateSync(query).map(({ property }) => property)).toEqual(['from']);
    query.from += '+07:00';
    expect(validateSync(query)).toEqual([]);
  });

  it('replays the stored response with the same hash and performs no order write', async () => {
    const ports = rentalServicePorts();
    ports.creation.claimIdempotency.mockResolvedValue({ state: 'COMPLETED', responseBody: null });
    const dto = request();
    const service = rentalCreationService(ports);
    await expect(service.create(user, toCreateRentalOrderInput(dto), 'retry')).resolves.toBeNull();
    expect(ports.creation.claimIdempotency.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        shopId: user.shopId,
        scope: 'rental-order.create',
        key: 'retry',
        requestHash: createHash('sha256').update(JSON.stringify(dto)).digest('hex'),
      }),
    );
    expect(ports.creation.createOrder.mock.calls).toHaveLength(0);
  });

  it('keeps the existing missing-order and invalid schedule errors', async () => {
    const ports = rentalServicePorts();
    ports.orderReader.get.mockResolvedValue(null);
    const service = rentalCreationService(ports);
    await expect(new RentalReadService(ports.orderReader).get(user, 'missing')).rejects.toThrow(
      'Không tìm thấy đơn thuê.',
    );
    const input = toCreateRentalOrderInput(request());
    input.rentalEndAt = input.rentalStartAt;
    await expect(service.create(user, input)).rejects.toThrow(
      'Thời gian bắt đầu thuê phải trước thời gian kết thúc thuê.',
    );
    expect(ports.creation.createOrder.mock.calls).toHaveLength(0);
  });

  it('retains report money strings and date conversion without remapping output', async () => {
    const rows = [
      { id: 'p', code: 'P001', name: 'Product', rentalCount: 2, bookedRevenue: '100000.00' },
    ];
    const repository: jest.Mocked<ReportRepository> = {
      shopTimezone: jest.fn(),
      revenue: jest.fn(),
      productPerformance: jest.fn().mockResolvedValue(rows),
      customerPerformance: jest.fn(),
    };
    const dto = plainToInstance(PerformanceQueryDto, {
      from: '2026-09-01T00:00:00+07:00',
      until: '2026-09-02T00:00:00+07:00',
      limit: '3',
    });
    const result = await new ReportService(repository, {
      now: () => new Date(),
    }).productPerformance(user, toPerformanceQuery(dto));
    expect(result).toBe(rows);
    expect(repository.productPerformance.mock.calls[0]?.[0]).toEqual({
      shopId: 'shop',
      from: new Date(dto.from!),
      until: new Date(dto.until!),
      limit: 3,
    });
    expect(JSON.stringify(result)).toBe(JSON.stringify(rows));
  });

  it('preserves empty pagination semantics', () => {
    expect(paginateMeta(1, 20, 0)).toEqual({ page: 1, limit: 20, total: 0, totalPages: 0 });
  });

  it('does not reinterpret optional null arrays accepted by transport validation', () => {
    const dto = plainToInstance(CreateRentalOrderReqDto, {
      customerId: 'customer',
      rentalStartAt: '2026-09-12',
      rentalEndAt: '2026-09-13',
      items: [{ variantId: 'variant' }],
      charges: null,
    });
    expect(JSON.stringify(toCreateRentalOrderInput(dto))).toBe(JSON.stringify(dto));
  });
});

describe('inner-layer import guard', () => {
  it('keeps transport/infrastructure dependencies and unknown results out of inner contracts', () => {
    const violations: string[] = [];
    function scan(dir: string) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const file = join(dir, entry.name);
        if (entry.isDirectory()) {
          scan(file);
          continue;
        }
        if (!file.endsWith('.ts') || !/[\\/](application|domain)[\\/]/.test(file)) continue;
        const source = readFileSync(file, 'utf8');
        const innerLayer = /[\\/](application|domain)[\\/]/.test(file);
        const application = /[\\/]application[\\/]/.test(file);
        if (
          innerLayer &&
          /\b(?:BadRequestException|NotFoundException|ConflictException|ForbiddenException|UnauthorizedException|HttpException|HttpStatus|InternalServerErrorException|ServiceUnavailableException|TooManyRequestsException)\b/.test(
            source,
          )
        )
          violations.push(file + ': HTTP transport dependency');
        if (innerLayer && /@(?:Cron|Interval|Timeout)\s*\(/.test(source))
          violations.push(file + ': scheduler decorator');
        if (source.includes('@modules/audit/application/audit.service'))
          violations.push(file + ': concrete audit dependency');
        const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
        const domain = /[\\/]domain[\\/]/.test(file);
        function visit(node: ts.Node) {
          if (
            (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
            node.moduleSpecifier &&
            ts.isStringLiteral(node.moduleSpecifier)
          ) {
            const target = node.moduleSpecifier.text;
            if (innerLayer && target === '@nestjs/schedule')
              violations.push(`${file}: scheduler runtime import`);
            if (
              application &&
              target === '@nestjs/common' &&
              ts.isImportDeclaration(node) &&
              node.importClause?.namedBindings
            ) {
              const bindings = node.importClause.namedBindings;
              if (ts.isNamedImports(bindings)) {
                for (const element of bindings.elements) {
                  if (!['Inject', 'Injectable', 'Optional'].includes(element.name.text))
                    violations.push(`${file}: non-DI Nest symbol ${element.name.text}`);
                }
              }
            }
            if (
              /\/api\/|\.dto$|swagger|class-validator|class-transformer|@prisma|\/infrastructure\//.test(
                target,
              ) ||
              (domain && /@nestjs|\/application\//.test(target))
            )
              violations.push(`${file}: ${target}`);
            if (
              /[\\/]modules[\\/]rentals[\\/]domain[\\/]/.test(file) &&
              /@modules\/(catalog|customers|deliveries|finance|settings)\/domain\/.*\.records/.test(
                target,
              )
            )
              violations.push(`${file}: cross-context record dependency ${target}`);
          }
          if (node.kind === ts.SyntaxKind.UnknownKeyword || node.kind === ts.SyntaxKind.AnyKeyword)
            violations.push(`${file}: untyped contract`);
          ts.forEachChild(node, visit);
        }
        visit(ast);
      }
    }
    scan(join(process.cwd(), 'src/modules'));
    expect(violations).toEqual([]);
  });
});

describe('cross-context module contracts', () => {
  it('allows foreign public contracts and module composition, not private layer imports', () => {
    const violations: string[] = [];
    const modulesRoot = join(process.cwd(), 'src/modules');

    function modulePath(file: string): { name: string; path: string } | null {
      const normalized = file.replace(/\\/g, '/');
      const match = normalized.match(/(?:^|\/)src\/modules\/([^/]+)\/(.*)$/);
      return match ? { name: match[1]!, path: match[2]! } : null;
    }

    function importedModule(file: string, target: string): { name: string; path: string } | null {
      if (target.startsWith('@modules/')) {
        const [, name, ...pathParts] = target.split('/');
        return name ? { name, path: pathParts.join('/') } : null;
      }
      if (target.startsWith('.')) return modulePath(resolve(dirname(file), target));
      return null;
    }

    function scan(dir: string) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const file = join(dir, entry.name);
        if (entry.isDirectory()) {
          scan(file);
          continue;
        }
        if (!file.endsWith('.ts')) continue;

        const source = readFileSync(file, 'utf8');
        const sourceContext = modulePath(file);
        if (!sourceContext) continue;
        const sourceModuleName = sourceContext.name;
        const sourcePath = sourceContext.path;
        const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);

        function checkTarget(target: string) {
          const targetContext = importedModule(file, target);
          if (!targetContext || targetContext.name === sourceModuleName) return;
          const isPublicContract =
            targetContext.path === 'public' || targetContext.path.startsWith('public/');
          const isModuleComposition =
            targetContext.path === `${targetContext.name}.module` ||
            targetContext.path === `${targetContext.name}.module.ts`;
          if (!isPublicContract && !isModuleComposition) {
            violations.push(`${file}: ${target}`);
          }
          const isTransactionalCapability =
            /transaction|rental-order-lock|completed-payment-reader/.test(targetContext.path);
          const isInfrastructureAdapter = sourcePath.startsWith('infrastructure/');
          if (isTransactionalCapability && !isInfrastructureAdapter) {
            violations.push(`${file}: transaction capability outside infrastructure: ${target}`);
          }
        }

        function visit(node: ts.Node) {
          if (
            (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
            node.moduleSpecifier &&
            ts.isStringLiteral(node.moduleSpecifier)
          ) {
            checkTarget(node.moduleSpecifier.text);
          }
          if (
            ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
              (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
            node.arguments[0] &&
            ts.isStringLiteral(node.arguments[0])
          ) {
            checkTarget(node.arguments[0].text);
          }
          ts.forEachChild(node, visit);
        }

        visit(ast);
      }
    }

    scan(modulesRoot);
    expect(violations).toEqual([]);
  });
});

describe('shared database boundary', () => {
  it('prevents shared database code from importing business modules', () => {
    const violations: string[] = [];
    const roots = ['src/database', 'src/common/database'].filter(existsSync);
    const moduleImport = /(?:@modules\/|(?:^|\/)modules\/)/;

    function scan(dir: string) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const file = join(dir, entry.name);
        if (entry.isDirectory()) {
          scan(file);
          continue;
        }
        if (!file.endsWith('.ts')) continue;

        const source = readFileSync(file, 'utf8');
        const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
        function visit(node: ts.Node) {
          if (
            (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
            node.moduleSpecifier &&
            ts.isStringLiteral(node.moduleSpecifier) &&
            moduleImport.test(node.moduleSpecifier.text)
          ) {
            violations.push(`${file}: ${node.moduleSpecifier.text}`);
          }
          if (
            ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
              (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
            node.arguments[0] &&
            ts.isStringLiteral(node.arguments[0]) &&
            moduleImport.test(node.arguments[0].text)
          ) {
            violations.push(`${file}: ${node.arguments[0].text}`);
          }
          ts.forEachChild(node, visit);
        }
        visit(ast);
      }
    }

    roots.forEach(scan);
    expect(violations).toEqual([]);
  });
});

describe('web layer architecture boundaries', () => {
  it('ensures web controllers and application services never import PrismaService directly', () => {
    const violations: string[] = [];
    function scan(dir: string) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const file = join(dir, entry.name);
        if (entry.isDirectory()) {
          scan(file);
          continue;
        }
        if (!file.endsWith('.ts')) continue;
        const isWebController = file.includes('/api/web/') || file.includes('\\api\\web\\');
        const isApplication = file.includes('/application/') || file.includes('\\application\\');
        if (!isWebController && !isApplication) continue;

        const source = readFileSync(file, 'utf8');
        if (
          source.includes('PrismaService') ||
          source.includes('@database/prisma/prisma.service')
        ) {
          violations.push(`${file}: forbidden PrismaService dependency`);
        }
      }
    }
    scan(join(process.cwd(), 'src/modules'));
    expect(violations).toEqual([]);
  });
});

describe('API persistence/config boundary', () => {
  it('keeps Prisma and direct environment access out of API modules', () => {
    const violations: string[] = [];
    function scan(dir: string) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const file = join(dir, entry.name);
        if (entry.isDirectory()) {
          scan(file);
          continue;
        }
        if (!file.endsWith('.ts') || !/[\\/]api[\\/]/.test(file)) continue;
        const source = readFileSync(file, 'utf8');
        const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
        function visit(node: ts.Node) {
          if (
            (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
            node.moduleSpecifier &&
            ts.isStringLiteral(node.moduleSpecifier) &&
            node.moduleSpecifier.text === '@prisma/client'
          ) {
            violations.push(`${file}: Prisma import`);
          }
          ts.forEachChild(node, visit);
        }
        visit(ast);
        if (/\bprocess\.env\b/.test(source)) violations.push(`${file}: direct environment access`);
      }
    }
    scan(join(process.cwd(), 'src/modules'));
    expect(violations).toEqual([]);
  });
});
