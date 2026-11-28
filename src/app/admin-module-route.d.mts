export type AdminArea='overview'|'local'|'stores'|'reservations'|'products'|'vacancies'|'promotions'|'payments'|'settings'|'commercial-notifications'|'publish'|'surveys'
export type AdminStoreFocus='details'|'hours'|'delivery'|'pickup'
export type AdminModuleRoute={tenantId:string;area:AdminArea;storeId:string;focus:AdminStoreFocus;trail:AdminArea[]}
export declare const ADMIN_AREAS:readonly AdminArea[]
export declare const ADMIN_STORE_FOCUSES:readonly AdminStoreFocus[]
export declare function readAdminModuleRoute(search:string,tenantId:string):AdminModuleRoute|null
export declare function writeAdminModuleRoute(search:string,route:AdminModuleRoute):string
export declare function parentAdminModuleRoute(route:AdminModuleRoute):AdminModuleRoute
