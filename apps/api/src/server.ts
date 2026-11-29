import { FoodLogisticsService } from './inventory/food-logistics-service.js';
import { loadServiceConfig } from '@xiaohai/config';
import { createDatabase } from '@xiaohai/db';
import { buildApp } from './app.js';
import { ConsumerAuthService } from './auth/consumer-auth-service.js';
import { DrizzleConsumerIdentityRepository } from './auth/consumer-repository.js';
import { ConsumerSessionService } from './auth/session.js';
import { HttpWeChatAuthProvider } from './auth/wechat-provider.js';
import { ScryptPasswordHasher } from './auth/password.js';
import { StaffAuthService } from './auth/staff-auth-service.js';
import { DrizzleStaffAccountRepository } from './auth/staff-repository.js';
import {
  DrizzleStaffAuthorizationRepository,
  StaffAuthorizationService,
} from './auth/staff-authorization.js';
import { StaffSessionService } from './auth/staff-session.js';
import { HomeCmsService } from './cms/home-cms-service.js';
import { CommerceService } from './commerce/commerce-service.js';
import { registerCommerceRoutes } from './commerce/commerce-routes.js';
import { StoreCatalogReadService } from './commerce/store-catalog-read-service.js';
import {
  registerHqCatalogEditRoutes,
  registerStoreCatalogEditRoutes,
  registerStoreCatalogReadRoutes,
} from './commerce/store-catalog-read-routes.js';
import { CatalogEditService } from './commerce/catalog-edit-service.js';
import { registerStoreCatalogCreateRoutes } from './commerce/store-catalog-create-routes.js';
import { registerFoodStockRoutes } from './inventory/food-stock-routes.js';
import { FoodStockOperationsService } from './inventory/food-stock-operations-service.js';
import { FoodBatchMovementService } from './inventory/food-batch-movement-service.js';
import { ProductImageUploadService } from './commerce/product-image-upload-service.js';
import { registerProductImageUploadRoutes } from './commerce/product-image-upload-routes.js';
import { createMerchantImageStorage } from './commerce/merchant-image-storage.js';
import { CatalogCorrectionService } from './commerce/catalog-correction-service.js';
import { registerCatalogCorrectionRoutes } from './commerce/catalog-correction-routes.js';
import { loadWeChatPayProvider } from './payments/wechat-pay.js';
import { PaymentService } from './payments/payment-service.js';
import { registerPaymentRoutes } from './payments/payment-routes.js';
import { ContentService } from './content/content-service.js';
import { registerContentRoutes } from './content/content-routes.js';
import { RedisAiQueue } from './ai/ai-queue.js';
import { AiPlatformService } from './ai/ai-service.js';
import { registerAiRoutes } from './ai/ai-routes.js';
import { StoryService } from './story/story-service.js';
import { registerStoryRoutes } from './story/story-routes.js';
import { PictureBookService } from './picture-book/picture-book-service.js';
import { registerPictureBookRoutes } from './picture-book/picture-book-routes.js';
import { createPrivateBosPlaybackResolver } from './picture-book/private-bos-urls.js';
import {
  createIsolatedReferenceImageStorage,
  isConnectedToIsolatedReferenceDatabase,
} from './picture-book/reference-image-import.js';
import { RedisImageQueue } from './picture-book/image-queue.js';
import { AnimationService } from './animation/animation-service.js';
import { registerAnimationRoutes } from './animation/animation-routes.js';
import { RedisVideoQueue } from './animation/video-queue.js';
import { RedisCompositionQueue } from './animation/composition-queue.js';
import { StoreNetworkService } from './stores/store-service.js';
import { registerStoreRoutes } from './stores/store-routes.js';
import { InventorySearchService } from './inventory/inventory-service.js';
import { registerInventoryRoutes } from './inventory/inventory-routes.js';
import { FoodBatchPreviewService } from './inventory/food-batch-preview-service.js';
import { registerFoodBatchPreviewRoutes } from './inventory/food-batch-preview-routes.js';
import { InventoryOperationsService } from './inventory/inventory-operations-service.js';
import { registerInventoryOperationsRoutes } from './inventory/inventory-operations-routes.js';
import { registerMeipingXlsRoutes } from './migration/meiping-xls-routes.js';
import { MeipingReviewService } from './migration/meiping-review-service.js';
import { registerMeipingReviewRoutes } from './migration/meiping-review-routes.js';
import { MeipingApplyService } from './migration/meiping-apply-service.js';
import { registerMeipingApplyRoutes } from './migration/meiping-apply-routes.js';
import { RentalService } from './rental/rental-service.js';
import { registerRentalRoutes } from './rental/rental-routes.js';
import { FulfillmentService } from './fulfillment/fulfillment-service.js';
import { registerFulfillmentRoutes } from './fulfillment/fulfillment-routes.js';
import { loadDeliveryProvider } from './fulfillment/delivery-provider.js';
import { FranchiseService } from './franchise/franchise-service.js';
import { registerFranchiseRoutes } from './franchise/franchise-routes.js';
import { CommissionService } from './commission/commission-service.js';
import { registerCommissionRoutes } from './commission/commission-routes.js';
import { FinanceService } from './finance/finance-service.js';
import { registerFinanceRoutes } from './finance/finance-routes.js';
import { AuditService } from './hq/audit-service.js';
import { registerAuditRoutes } from './hq/audit-routes.js';
import { HqReadService } from './hq/hq-read-service.js';
import { registerHqReadRoutes } from './hq/hq-read-routes.js';
import { StaffAdminService } from './hq/staff-admin-service.js';
import { registerStaffAdminRoutes } from './hq/staff-admin-routes.js';
import { RedisRateLimitStore } from './security/rate-limit.js';
import { registerPublicLaunchWriteFreeze } from './security/public-transaction-freeze.js';

const config = loadServiceConfig(process.env);
const { db, pool } = createDatabase(process.env);
const provider = new HttpWeChatAuthProvider(
  config.WECHAT_APP_ID,
  config.WECHAT_APP_SECRET,
  config.WECHAT_AUTH_TIMEOUT_MS,
);
const sessions = new ConsumerSessionService(
  config.CONSUMER_SESSION_SECRET,
  config.CONSUMER_SESSION_TTL_SECONDS,
);
const consumerAuth = new ConsumerAuthService(
  config.WECHAT_APP_ID,
  provider,
  new DrizzleConsumerIdentityRepository(db),
  sessions,
);
const staffSessions = new StaffSessionService(
  config.STAFF_SESSION_SECRET,
  config.STAFF_SESSION_TTL_SECONDS,
);
const passwordHasher = new ScryptPasswordHasher();
const staffAuth = new StaffAuthService(
  new DrizzleStaffAccountRepository(db),
  passwordHasher,
  staffSessions,
);
const staffAuthorization = new StaffAuthorizationService(
  new DrizzleStaffAuthorizationRepository(db),
  staffSessions,
);
const homeCms = new HomeCmsService(db);
const commission = new CommissionService(db);
const commerce = new CommerceService(
  db,
  commission,
  config.STAFF_SESSION_SECRET,
  config.FOOD_CHECKOUT_ENABLED,
);
const stores = new StoreNetworkService(db);
const inventory = new InventoryOperationsService(db, config.FOOD_STOCK_WRITES_ENABLED);
const content = new ContentService(db);
const rateLimitStore = new RedisRateLimitStore(config.REDIS_URL);
const app = buildApp({
  consumerAuth,
  staffAuth,
  staffAuthorization,
  homeCms,
  rateLimitStore,
  readiness: async () => {
    const result = await Promise.allSettled([pool.query('select 1'), rateLimitStore.ping()]);
    const ready = result.every((item) => item.status === 'fulfilled' && item.value !== false);
    if (!ready) app.log.warn({ event: 'DEPENDENCY_UNAVAILABLE' }, 'API readiness failed');
    return ready;
  },
  // Production V1 places exactly one HTTPS/WAF proxy hop in front of Fastify.
  // Direct local development remains untrusted so X-Forwarded-For cannot spoof rate-limit identity.
  trustProxy: config.APP_ENV === 'dev' ? false : 1,
});
registerPublicLaunchWriteFreeze(app, config.APP_ENV);
registerCommerceRoutes(app, { commerce, consumerSessions: sessions, staffAuthorization });
const storeCatalogRead = new StoreCatalogReadService(db);
registerStoreCatalogReadRoutes(app, {
  staffAuthorization,
  stores,
  catalog: storeCatalogRead,
});
registerStoreCatalogEditRoutes(app, {
  staffAuthorization,
  stores,
  catalog: new CatalogEditService(db, config.STAFF_SESSION_SECRET),
});
registerStoreCatalogCreateRoutes(app, {
  staffAuthorization,
  stores,
  commerce,
});
registerHqCatalogEditRoutes(app, {
  staffAuthorization,
  stores: new StoreNetworkService(db),
  catalog: new StoreCatalogReadService(db),
  editor: new CatalogEditService(db, config.STAFF_SESSION_SECRET),
});
registerProductImageUploadRoutes(app, {
  staffAuthorization,
  stores,
  images: new ProductImageUploadService(db, createMerchantImageStorage(process.env)),
});
registerCatalogCorrectionRoutes(app, {
  staffAuthorization,
  stores,
  corrections: new CatalogCorrectionService(db),
});
registerPaymentRoutes(app, {
  payments: new PaymentService(db, loadWeChatPayProvider(process.env), commission),
  consumerSessions: sessions,
  staffAuthorization,
});
registerContentRoutes(app, { content, consumerSessions: sessions, staffAuthorization });
registerStoreRoutes(app, { stores, staffAuthorization });
registerInventoryRoutes(app, { inventory: new InventorySearchService(db) });
registerFoodBatchPreviewRoutes(app, {
  staffAuthorization,
  stores,
  food: new FoodBatchPreviewService(db),
});
registerInventoryOperationsRoutes(app, { operations: inventory, staffAuthorization });
registerFoodStockRoutes(app, {
  staffAuthorization,
  food: new FoodStockOperationsService(db, config.FOOD_CHECKOUT_ENABLED),
  logistics: new FoodLogisticsService(db, config.FOOD_STOCK_WRITES_ENABLED),
  movement: new FoodBatchMovementService(db),
  writesEnabled: config.FOOD_STOCK_WRITES_ENABLED,
});
registerMeipingXlsRoutes(app, { staffAuthorization, stores, inventory, db });
registerMeipingReviewRoutes(app, {
  review: new MeipingReviewService(db),
  staffAuthorization,
  stores,
  inventory,
  db,
});
registerMeipingApplyRoutes(app, {
  apply: new MeipingApplyService(
    db,
    process.env.MEIPING_IMPORT_EXECUTION_ENABLED === 'true' &&
      process.env.MEIPING_IMPORT_EXECUTION_CONFIRMATION === 'LOCAL_ONLY' &&
      process.env.APP_ENV !== 'production' &&
      process.env.NODE_ENV !== 'production',
  ),
  staffAuthorization,
  stores,
});
const pickupCodeSecret = config.PICKUP_CODE_SECRET ?? config.STAFF_SESSION_SECRET;
registerRentalRoutes(app, {
  rental: new RentalService(db, config.RENTAL_LOAN_DAYS, pickupCodeSecret),
  consumerSessions: sessions,
  staffAuthorization,
});
registerFulfillmentRoutes(app, {
  fulfillment: new FulfillmentService(
    db,
    commerce,
    pickupCodeSecret,
    loadDeliveryProvider(config.DELIVERY_PROVIDER),
    config.FOOD_CHECKOUT_ENABLED,
  ),
  consumerSessions: sessions,
  staffAuthorization,
});
registerFranchiseRoutes(app, {
  franchise: new FranchiseService(db),
  consumerSessions: sessions,
  staffAuthorization,
});
registerCommissionRoutes(app, { commission, consumerSessions: sessions, staffAuthorization });
registerFinanceRoutes(app, { finance: new FinanceService(db), staffAuthorization });
registerHqReadRoutes(app, { hqRead: new HqReadService(db), staffAuthorization });
registerStaffAdminRoutes(app, {
  staffAdmin: new StaffAdminService(db, passwordHasher),
  staffAuthorization,
});
registerAuditRoutes(app, { audit: new AuditService(db), staffAuthorization });
const aiQueue = new RedisAiQueue(config.REDIS_URL, () =>
  app.log.error({ errorCode: 'REDIS_UNAVAILABLE' }, 'AI queue Redis error'),
);
registerAiRoutes(app, { ai: new AiPlatformService(db, aiQueue, app.log), staffAuthorization });

const story = new StoryService(
  db,
  aiQueue,
  {
    enabled: config.STORY_AI_ENABLED,
    provider: config.STORY_AI_PROVIDER,
    model: config.STORY_AI_MODEL,
    maxAttempts: config.STORY_AI_MAX_ATTEMPTS,
    timeoutMs: config.STORY_AI_TIMEOUT_MS,
  },
  app.log,
);

registerStoryRoutes(app, {
  story,
  consumerSessions: sessions,
});

const imageQueue = new RedisImageQueue(config.REDIS_URL, () =>
  app.log.error({ errorCode: 'REDIS_UNAVAILABLE' }, 'Picture Book image queue Redis error'),
);
// Independently verify the connected database, not just the supplied URL. No
// reference-import route is activated if the database identity cannot be read.
const isolatedReferenceStorageCandidate = createIsolatedReferenceImageStorage(process.env);
let isolatedReferenceStorage = undefined;
if (
  isolatedReferenceStorageCandidate &&
  (await isConnectedToIsolatedReferenceDatabase(process.env, () =>
    pool.query<{ name: string }>('select current_database() as name'),
  ))
) {
  isolatedReferenceStorage = isolatedReferenceStorageCandidate;
}

const pictureBook = new PictureBookService(
  db,
  aiQueue,
  imageQueue,
  {
    enabled: config.PICTURE_BOOK_AI_ENABLED,
    provider: config.PICTURE_BOOK_AI_PROVIDER,
    model: config.PICTURE_BOOK_AI_MODEL,
    maxAttempts: config.PICTURE_BOOK_AI_MAX_ATTEMPTS,
    timeoutMs: config.PICTURE_BOOK_AI_TIMEOUT_MS,
    imageEnabled: config.PICTURE_BOOK_IMAGE_ENABLED,
    imageProvider: config.PICTURE_BOOK_IMAGE_PROVIDER,
    imageModel: config.PICTURE_BOOK_IMAGE_MODEL,
    imageBudget:
      config.PICTURE_BOOK_IMAGE_BUDGET_ENABLED &&
      config.PICTURE_BOOK_IMAGE_BUDGET_KEY &&
      config.PICTURE_BOOK_IMAGE_BUDGET_RESERVATION_MINOR &&
      config.PICTURE_BOOK_IMAGE_BUDGET_GLOBAL_LIMIT_MINOR &&
      config.PICTURE_BOOK_IMAGE_BUDGET_CONSUMER_LIMIT_MINOR &&
      config.PICTURE_BOOK_IMAGE_BUDGET_WINDOW_KEY
        ? {
            budgetKey: config.PICTURE_BOOK_IMAGE_BUDGET_KEY,
            amountMinor: config.PICTURE_BOOK_IMAGE_BUDGET_RESERVATION_MINOR,
            globalLimitMinor: config.PICTURE_BOOK_IMAGE_BUDGET_GLOBAL_LIMIT_MINOR,
            consumerLimitMinor: config.PICTURE_BOOK_IMAGE_BUDGET_CONSUMER_LIMIT_MINOR,
            windowKey: config.PICTURE_BOOK_IMAGE_BUDGET_WINDOW_KEY,
          }
        : undefined,
  },
  app.log,
  createPrivateBosPlaybackResolver(process.env),
  isolatedReferenceStorage,
);

registerPictureBookRoutes(app, {
  pictureBook,
  consumerSessions: sessions,
});

const videoQueue = new RedisVideoQueue(config.REDIS_URL, () =>
  app.log.error({ errorCode: 'REDIS_UNAVAILABLE' }, 'Animation video queue Redis error'),
);
const compositionQueue = new RedisCompositionQueue(config.REDIS_URL, () =>
  app.log.error({ errorCode: 'REDIS_UNAVAILABLE' }, 'Animation composition queue Redis error'),
);

registerAnimationRoutes(app, {
  animation: new AnimationService(
    db,
    aiQueue,
    {
      enabled: config.ANIMATION_AI_ENABLED,
      provider: config.ANIMATION_AI_PROVIDER,
      model: config.ANIMATION_AI_MODEL,
      maxAttempts: config.ANIMATION_AI_MAX_ATTEMPTS,
      timeoutMs: config.ANIMATION_AI_TIMEOUT_MS,
    },
    app.log,
    videoQueue,
    {
      enabled: config.ANIMATION_VIDEO_ENABLED,
      provider: config.ANIMATION_VIDEO_PROVIDER,
      model: config.ANIMATION_VIDEO_MODEL,
    },
    compositionQueue,
    {
      compositionEnabled: config.ANIMATION_COMPOSITION_ENABLED,
      maxGenerations: config.ANIMATION_MAX_GENERATIONS,
      maxCompositions: config.ANIMATION_MAX_COMPOSITIONS,
      maxPlannedDurationMs: config.ANIMATION_MAX_PLANNED_DURATION_MS,
    },
  ),
  consumerSessions: sessions,
});

app.addHook('onClose', async () => {
  await rateLimitStore.close();
  await aiQueue.close();
  await imageQueue.close();
  await videoQueue.close();
  await compositionQueue.close();
  await pool.end();
});
try {
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  app.log.error({ err: error }, 'API startup failed');
  process.exitCode = 1;
}
