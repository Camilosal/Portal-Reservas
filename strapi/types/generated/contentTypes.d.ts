import type { Schema, Struct } from '@strapi/strapi';

export interface AdminApiToken extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_api_tokens';
  info: {
    description: '';
    displayName: 'Api Token';
    name: 'Api Token';
    pluralName: 'api-tokens';
    singularName: 'api-token';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    accessKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    adminPermissions: Schema.Attribute.Relation<
      'oneToMany',
      'admin::permission'
    >;
    adminUserOwner: Schema.Attribute.Relation<'manyToOne', 'admin::user'>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }> &
      Schema.Attribute.DefaultTo<''>;
    encryptedKey: Schema.Attribute.Text &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    expiresAt: Schema.Attribute.DateTime;
    kind: Schema.Attribute.Enumeration<['content-api', 'admin']> &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'content-api'>;
    lastUsedAt: Schema.Attribute.DateTime;
    lifespan: Schema.Attribute.BigInteger;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'admin::api-token'> &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    permissions: Schema.Attribute.Relation<
      'oneToMany',
      'admin::api-token-permission'
    >;
    publishedAt: Schema.Attribute.DateTime;
    type: Schema.Attribute.Enumeration<['read-only', 'full-access', 'custom']> &
      Schema.Attribute.DefaultTo<'read-only'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface AdminApiTokenPermission extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_api_token_permissions';
  info: {
    description: '';
    displayName: 'API Token Permission';
    name: 'API Token Permission';
    pluralName: 'api-token-permissions';
    singularName: 'api-token-permission';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    action: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'admin::api-token-permission'
    > &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    token: Schema.Attribute.Relation<'manyToOne', 'admin::api-token'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface AdminPermission extends Struct.CollectionTypeSchema {
  collectionName: 'admin_permissions';
  info: {
    description: '';
    displayName: 'Permission';
    name: 'Permission';
    pluralName: 'permissions';
    singularName: 'permission';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    action: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    actionParameters: Schema.Attribute.JSON & Schema.Attribute.DefaultTo<{}>;
    apiToken: Schema.Attribute.Relation<'manyToOne', 'admin::api-token'>;
    conditions: Schema.Attribute.JSON & Schema.Attribute.DefaultTo<[]>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'admin::permission'> &
      Schema.Attribute.Private;
    properties: Schema.Attribute.JSON & Schema.Attribute.DefaultTo<{}>;
    publishedAt: Schema.Attribute.DateTime;
    role: Schema.Attribute.Relation<'manyToOne', 'admin::role'>;
    subject: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface AdminRole extends Struct.CollectionTypeSchema {
  collectionName: 'admin_roles';
  info: {
    description: '';
    displayName: 'Role';
    name: 'Role';
    pluralName: 'roles';
    singularName: 'role';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    code: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'admin::role'> &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    permissions: Schema.Attribute.Relation<'oneToMany', 'admin::permission'>;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    users: Schema.Attribute.Relation<'manyToMany', 'admin::user'>;
  };
}

export interface AdminSession extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_sessions';
  info: {
    description: 'Session Manager storage';
    displayName: 'Session';
    name: 'Session';
    pluralName: 'sessions';
    singularName: 'session';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
    i18n: {
      localized: false;
    };
  };
  attributes: {
    absoluteExpiresAt: Schema.Attribute.DateTime & Schema.Attribute.Private;
    childId: Schema.Attribute.String & Schema.Attribute.Private;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    deviceId: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    expiresAt: Schema.Attribute.DateTime &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'admin::session'> &
      Schema.Attribute.Private;
    metadata: Schema.Attribute.JSON & Schema.Attribute.Private;
    origin: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    sessionId: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    status: Schema.Attribute.String & Schema.Attribute.Private;
    type: Schema.Attribute.String & Schema.Attribute.Private;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    userId: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
  };
}

export interface AdminTransferToken extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_transfer_tokens';
  info: {
    description: '';
    displayName: 'Transfer Token';
    name: 'Transfer Token';
    pluralName: 'transfer-tokens';
    singularName: 'transfer-token';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    accessKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }> &
      Schema.Attribute.DefaultTo<''>;
    expiresAt: Schema.Attribute.DateTime;
    lastUsedAt: Schema.Attribute.DateTime;
    lifespan: Schema.Attribute.BigInteger;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'admin::transfer-token'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    permissions: Schema.Attribute.Relation<
      'oneToMany',
      'admin::transfer-token-permission'
    >;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface AdminTransferTokenPermission
  extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_transfer_token_permissions';
  info: {
    description: '';
    displayName: 'Transfer Token Permission';
    name: 'Transfer Token Permission';
    pluralName: 'transfer-token-permissions';
    singularName: 'transfer-token-permission';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    action: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'admin::transfer-token-permission'
    > &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    token: Schema.Attribute.Relation<'manyToOne', 'admin::transfer-token'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface AdminUser extends Struct.CollectionTypeSchema {
  collectionName: 'admin_users';
  info: {
    description: '';
    displayName: 'User';
    name: 'User';
    pluralName: 'users';
    singularName: 'user';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    apiTokens: Schema.Attribute.Relation<'oneToMany', 'admin::api-token'> &
      Schema.Attribute.Private;
    blocked: Schema.Attribute.Boolean &
      Schema.Attribute.Private &
      Schema.Attribute.DefaultTo<false>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    email: Schema.Attribute.Email &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 6;
      }>;
    firstname: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    isActive: Schema.Attribute.Boolean &
      Schema.Attribute.Private &
      Schema.Attribute.DefaultTo<false>;
    lastname: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'admin::user'> &
      Schema.Attribute.Private;
    password: Schema.Attribute.Password &
      Schema.Attribute.Private &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 6;
      }>;
    preferedLanguage: Schema.Attribute.String;
    publishedAt: Schema.Attribute.DateTime;
    registrationToken: Schema.Attribute.String & Schema.Attribute.Private;
    resetPasswordToken: Schema.Attribute.String & Schema.Attribute.Private;
    resetPasswordTokenExpiresAt: Schema.Attribute.DateTime &
      Schema.Attribute.Private;
    roles: Schema.Attribute.Relation<'manyToMany', 'admin::role'> &
      Schema.Attribute.Private;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    username: Schema.Attribute.String;
  };
}

export interface ApiAliadoAliado extends Struct.CollectionTypeSchema {
  collectionName: 'aliados';
  info: {
    description: 'Operadores, aliados, anfitriones y proveedores que gestionan recursos';
    displayName: 'Aliado';
    pluralName: 'aliados';
    singularName: 'aliado';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    activo: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<true>;
    comision_porcentaje: Schema.Attribute.Decimal &
      Schema.Attribute.DefaultTo<0>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    email: Schema.Attribute.Email;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::aliado.aliado'
    > &
      Schema.Attribute.Private;
    metadata: Schema.Attribute.JSON;
    nombre: Schema.Attribute.String & Schema.Attribute.Required;
    origenes: Schema.Attribute.JSON;
    publishedAt: Schema.Attribute.DateTime;
    recursos: Schema.Attribute.Relation<
      'oneToMany',
      'api::recurso-reservable.recurso-reservable'
    >;
    roles: Schema.Attribute.JSON & Schema.Attribute.DefaultTo<[]>;
    slug: Schema.Attribute.UID<'nombre'>;
    telefono: Schema.Attribute.String;
    tipo: Schema.Attribute.Enumeration<
      ['operador', 'aliado', 'anfitrion', 'proveedor']
    > &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'aliado'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    usuario: Schema.Attribute.Relation<
      'oneToOne',
      'plugin::users-permissions.user'
    >;
  };
}

export interface ApiClienteCliente extends Struct.CollectionTypeSchema {
  collectionName: 'clientes';
  info: {
    description: 'Personas que realizan reservas';
    displayName: 'Cliente';
    pluralName: 'clientes';
    singularName: 'cliente';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    documento_numero: Schema.Attribute.String;
    documento_tipo: Schema.Attribute.String;
    email: Schema.Attribute.Email;
    historial_reservas: Schema.Attribute.Relation<
      'oneToMany',
      'api::reserva.reserva'
    >;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::cliente.cliente'
    > &
      Schema.Attribute.Private;
    metadata: Schema.Attribute.JSON;
    nombre: Schema.Attribute.String & Schema.Attribute.Required;
    origen: Schema.Attribute.Enumeration<
      ['iwage', 'marca_personal', 'directo', 'espacios_plus']
    >;
    origen_contact_id: Schema.Attribute.String;
    publishedAt: Schema.Attribute.DateTime;
    telefono: Schema.Attribute.String;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    usuario: Schema.Attribute.Relation<
      'oneToOne',
      'plugin::users-permissions.user'
    >;
  };
}

export interface ApiCodigoCodigo extends Struct.CollectionTypeSchema {
  collectionName: 'codigos';
  info: {
    description: 'C\u00F3digos Amigo del laboratorio vivo: un c\u00F3digo por l\u00EDnea de aporte aprobada. Solo se guarda el hash; el valor en claro se muestra una vez al emitir y se env\u00EDa por correo.';
    displayName: 'Codigo';
    pluralName: 'codigos';
    singularName: 'codigo';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    canal_entrega: Schema.Attribute.String;
    codigo_hash: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    cola: Schema.Attribute.String;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    email_aportante: Schema.Attribute.String & Schema.Attribute.Required;
    emitida_en: Schema.Attribute.DateTime;
    entregada_en: Schema.Attribute.DateTime;
    estado: Schema.Attribute.Enumeration<
      ['activo', 'redimido', 'entregado', 'anulado']
    > &
      Schema.Attribute.DefaultTo<'activo'>;
    evidencia: Schema.Attribute.Text;
    experimento_slug: Schema.Attribute.String & Schema.Attribute.Required;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::codigo.codigo'
    > &
      Schema.Attribute.Private;
    moneda: Schema.Attribute.String & Schema.Attribute.DefaultTo<'COP'>;
    monto: Schema.Attribute.Decimal & Schema.Attribute.Required;
    motivo_anulacion: Schema.Attribute.Text;
    nombre_aportante: Schema.Attribute.String;
    orden_codigo: Schema.Attribute.String;
    publishedAt: Schema.Attribute.DateTime;
    reconocimiento: Schema.Attribute.String;
    redimida_en: Schema.Attribute.DateTime;
    tipo_reconocimiento: Schema.Attribute.Enumeration<['digital', 'fisico']>;
    tramo: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    verificada_en: Schema.Attribute.DateTime;
  };
}

export interface ApiConfiguracionConfiguracion extends Struct.SingleTypeSchema {
  collectionName: 'configuraciones';
  info: {
    description: 'Configuraci\u00F3n global del sistema de reservas';
    displayName: 'Configuraci\u00F3n';
    pluralName: 'configuraciones';
    singularName: 'configuracion';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    bold_api_key_prod: Schema.Attribute.String & Schema.Attribute.Private;
    bold_api_key_sandbox: Schema.Attribute.String & Schema.Attribute.Private;
    bold_webhook_secret: Schema.Attribute.String & Schema.Attribute.Private;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    email_notificaciones: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::configuracion.configuracion'
    > &
      Schema.Attribute.Private;
    politica_cancelacion_horas: Schema.Attribute.Integer &
      Schema.Attribute.DefaultTo<24>;
    publishedAt: Schema.Attribute.DateTime;
    tiempo_expiracion_minutos: Schema.Attribute.Integer &
      Schema.Attribute.DefaultTo<30>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    whatsapp_notificaciones: Schema.Attribute.String;
    wompi_events_secret: Schema.Attribute.String & Schema.Attribute.Private;
    wompi_integrity_secret: Schema.Attribute.String & Schema.Attribute.Private;
    wompi_private_key: Schema.Attribute.String & Schema.Attribute.Private;
    wompi_public_key: Schema.Attribute.String & Schema.Attribute.Private;
  };
}

export interface ApiDisponibilidadDisponibilidad
  extends Struct.CollectionTypeSchema {
  collectionName: 'disponibilidades';
  info: {
    description: 'Slots y bloques de disponibilidad por recurso';
    displayName: 'Disponibilidad';
    pluralName: 'disponibilidades';
    singularName: 'disponibilidad';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    capacidad_ocupada: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    capacidad_total: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<1>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    estado: Schema.Attribute.Enumeration<
      ['abierto', 'bloqueado', 'agotado', 'cancelado']
    > &
      Schema.Attribute.DefaultTo<'abierto'>;
    fecha: Schema.Attribute.Date & Schema.Attribute.Required;
    hora_fin: Schema.Attribute.Time;
    hora_inicio: Schema.Attribute.Time;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::disponibilidad.disponibilidad'
    > &
      Schema.Attribute.Private;
    notas: Schema.Attribute.Text;
    precio_override: Schema.Attribute.Decimal;
    publishedAt: Schema.Attribute.DateTime;
    recurso: Schema.Attribute.Relation<
      'manyToOne',
      'api::recurso-reservable.recurso-reservable'
    >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiLiquidacionAliadoLiquidacionAliado
  extends Struct.CollectionTypeSchema {
  collectionName: 'liquidaciones_aliados';
  info: {
    description: 'Cierre mensual auditable de liquidaciones por aliado con referencia y fecha de pago';
    displayName: 'Liquidaci\u00F3n Aliado';
    pluralName: 'liquidaciones-aliados';
    singularName: 'liquidacion-aliado';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    aliado: Schema.Attribute.Relation<'manyToOne', 'api::aliado.aliado'> &
      Schema.Attribute.Required;
    bruto_ordenes: Schema.Attribute.Float & Schema.Attribute.DefaultTo<0>;
    bruto_reservas: Schema.Attribute.Float & Schema.Attribute.DefaultTo<0>;
    comision: Schema.Attribute.Float &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<0>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    desglose_json: Schema.Attribute.JSON;
    estado: Schema.Attribute.Enumeration<['borrador', 'aprobada', 'pagada']> &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'borrador'>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::liquidacion-aliado.liquidacion-aliado'
    > &
      Schema.Attribute.Private;
    neto: Schema.Attribute.Float &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<0>;
    notas: Schema.Attribute.Text;
    pagada_en: Schema.Attribute.DateTime;
    periodo: Schema.Attribute.String & Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    referencia_pago: Schema.Attribute.String;
    total_bruto: Schema.Attribute.Float &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<0>;
    total_ordenes: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    total_reservas: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiOrdenOrden extends Struct.CollectionTypeSchema {
  collectionName: 'ordenes';
  info: {
    description: 'Orden que agrupa varias reservas en un solo pago';
    displayName: 'Orden';
    pluralName: 'ordenes';
    singularName: 'orden';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    cancelada_en: Schema.Attribute.DateTime;
    cliente: Schema.Attribute.Relation<'manyToOne', 'api::cliente.cliente'>;
    codigo: Schema.Attribute.UID;
    confirmada_en: Schema.Attribute.DateTime;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    estado: Schema.Attribute.Enumeration<
      [
        'pendiente_pago',
        'confirmada',
        'completada',
        'cancelada',
        'reembolsada',
        'expirada',
      ]
    > &
      Schema.Attribute.DefaultTo<'pendiente_pago'>;
    expira_en: Schema.Attribute.DateTime;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'api::orden.orden'> &
      Schema.Attribute.Private;
    metadata: Schema.Attribute.JSON;
    moneda: Schema.Attribute.String & Schema.Attribute.DefaultTo<'COP'>;
    notas_cliente: Schema.Attribute.Text;
    origen_url: Schema.Attribute.String;
    pago: Schema.Attribute.Relation<'oneToOne', 'api::pago.pago'>;
    precio_total: Schema.Attribute.Decimal;
    publishedAt: Schema.Attribute.DateTime;
    reservas: Schema.Attribute.Relation<'oneToMany', 'api::reserva.reserva'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiPagoEventoPagoEvento extends Struct.CollectionTypeSchema {
  collectionName: 'pago_eventos';
  info: {
    description: 'Bandeja de salida durable de resultados Wompi para IwaGranja';
    displayName: 'Evento de pago';
    pluralName: 'pago-eventos';
    singularName: 'pago-evento';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    amount_in_cents: Schema.Attribute.BigInteger & Schema.Attribute.Required;
    claim_token: Schema.Attribute.String;
    claim_until: Schema.Attribute.DateTime;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    currency: Schema.Attribute.String & Schema.Attribute.Required;
    delivered_at: Schema.Attribute.DateTime;
    delivery_attempts: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<0>;
    delivery_status: Schema.Attribute.Enumeration<
      ['pending', 'delivered', 'review', 'exhausted']
    > &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'pending'>;
    environment: Schema.Attribute.Enumeration<['test', 'prod']> &
      Schema.Attribute.Required;
    event_id: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    event_payload: Schema.Attribute.JSON & Schema.Attribute.Required;
    last_attempt_at: Schema.Attribute.DateTime;
    last_error_code: Schema.Attribute.String;
    last_http_status: Schema.Attribute.Integer;
    last_manual_resend_at: Schema.Attribute.DateTime;
    last_manual_resend_by: Schema.Attribute.String;
    last_manual_resend_evidence: Schema.Attribute.String;
    last_manual_resend_reason: Schema.Attribute.Text;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::pago-evento.pago-evento'
    > &
      Schema.Attribute.Private;
    manual_resend_count: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<0>;
    next_retry_at: Schema.Attribute.DateTime;
    payment_document_id: Schema.Attribute.String;
    provider_status: Schema.Attribute.String & Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    received_at: Schema.Attribute.DateTime & Schema.Attribute.Required;
    reference_id: Schema.Attribute.String & Schema.Attribute.Required;
    target_app: Schema.Attribute.Enumeration<['iwagranja', 'formacion']> &
      Schema.Attribute.DefaultTo<'iwagranja'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    wompi_transaction_id: Schema.Attribute.String & Schema.Attribute.Required;
  };
}

export interface ApiPagoRevisionPagoRevision
  extends Struct.CollectionTypeSchema {
  collectionName: 'pago_revisiones';
  info: {
    description: 'Casos auditables de conciliaci\u00F3n de pagos Wompi';
    displayName: 'Revisi\u00F3n de pago';
    pluralName: 'pago-revisiones';
    singularName: 'pago-revision';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    case_key: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    environment: Schema.Attribute.String;
    event_document_id: Schema.Attribute.String;
    event_id: Schema.Attribute.String;
    evidence_reference: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::pago-revision.pago-revision'
    > &
      Schema.Attribute.Private;
    opened_at: Schema.Attribute.DateTime & Schema.Attribute.Required;
    payment_document_id: Schema.Attribute.String;
    publishedAt: Schema.Attribute.DateTime;
    reason_code: Schema.Attribute.String & Schema.Attribute.Required;
    reason_details: Schema.Attribute.JSON;
    reference_id: Schema.Attribute.String;
    resolution: Schema.Attribute.Text;
    resolved_at: Schema.Attribute.DateTime;
    resolved_by: Schema.Attribute.String;
    status: Schema.Attribute.Enumeration<
      ['waiting_reference', 'open', 'resolved']
    > &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'open'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    wompi_transaction_id: Schema.Attribute.String;
  };
}

export interface ApiPagoPago extends Struct.CollectionTypeSchema {
  collectionName: 'pagos';
  info: {
    description: 'Transacciones de pago via Wompi';
    displayName: 'Pago';
    pluralName: 'pagos';
    singularName: 'pago';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    bold_payment_id: Schema.Attribute.String;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    datos_transaccion: Schema.Attribute.JSON;
    environment: Schema.Attribute.Enumeration<['test', 'prod']>;
    estado: Schema.Attribute.Enumeration<
      [
        'creado',
        'pendiente',
        'aprobado',
        'rechazado',
        'anulado',
        'reembolsado',
        'error',
      ]
    > &
      Schema.Attribute.DefaultTo<'creado'>;
    expirado_en: Schema.Attribute.DateTime;
    idempotency_key: Schema.Attribute.String & Schema.Attribute.Unique;
    intention_fingerprint: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'api::pago.pago'> &
      Schema.Attribute.Private;
    metodo_pago: Schema.Attribute.String;
    moneda: Schema.Attribute.String & Schema.Attribute.DefaultTo<'COP'>;
    monto: Schema.Attribute.Decimal & Schema.Attribute.Required;
    orden: Schema.Attribute.Relation<'oneToOne', 'api::orden.orden'>;
    pagado_en: Schema.Attribute.DateTime;
    pasarela: Schema.Attribute.String & Schema.Attribute.DefaultTo<'wompi'>;
    publishedAt: Schema.Attribute.DateTime;
    purpose: Schema.Attribute.Enumeration<
      ['reservation', 'order', 'subscription']
    > &
      Schema.Attribute.DefaultTo<'reservation'>;
    reference_id: Schema.Attribute.String & Schema.Attribute.Unique;
    reserva: Schema.Attribute.Relation<'oneToOne', 'api::reserva.reserva'>;
    result_delivery_attempts: Schema.Attribute.Integer &
      Schema.Attribute.DefaultTo<0>;
    result_delivery_error: Schema.Attribute.Text;
    result_delivery_event_id: Schema.Attribute.String;
    result_delivery_last_at: Schema.Attribute.DateTime;
    result_delivery_migrated_at: Schema.Attribute.DateTime;
    result_delivery_payload: Schema.Attribute.JSON;
    result_delivery_status: Schema.Attribute.Enumeration<
      ['not_required', 'pending', 'delivered', 'failed']
    > &
      Schema.Attribute.DefaultTo<'not_required'>;
    return_url: Schema.Attribute.String;
    source_app: Schema.Attribute.Enumeration<['reservas', 'iwagranja']> &
      Schema.Attribute.DefaultTo<'reservas'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    webhook_payload: Schema.Attribute.JSON;
    wompi_transaction_id: Schema.Attribute.String & Schema.Attribute.Unique;
  };
}

export interface ApiRecursoReservableRecursoReservable
  extends Struct.CollectionTypeSchema {
  collectionName: 'recursos_reservables';
  info: {
    description: 'Cat\u00E1logo de todo lo reservable (experiencias, servicios, productos, etc.)';
    displayName: 'Recurso Reservable';
    pluralName: 'recursos-reservables';
    singularName: 'recurso-reservable';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    activo: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<true>;
    aliado: Schema.Attribute.Relation<'manyToOne', 'api::aliado.aliado'>;
    capacidad_maxima: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<1>;
    clasificacion_ecosistema: Schema.Attribute.Enumeration<
      [
        'asociado_formacion',
        'bien_fisico_tienda',
        'servicio_fisico_tienda',
        'servicio_tecnico_pendiente_formacion',
      ]
    >;
    comision_override_pct: Schema.Attribute.Decimal;
    config_disponibilidad: Schema.Attribute.JSON;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    descripcion: Schema.Attribute.Text;
    disponibilidades: Schema.Attribute.Relation<
      'oneToMany',
      'api::disponibilidad.disponibilidad'
    >;
    duracion_minutos: Schema.Attribute.Integer;
    estado_publicacion: Schema.Attribute.Enumeration<
      [
        'borrador',
        'pendiente_aprobacion',
        'ajustes_solicitados',
        'publicado',
        'rechazado',
        'pausado',
      ]
    > &
      Schema.Attribute.DefaultTo<'publicado'>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::recurso-reservable.recurso-reservable'
    > &
      Schema.Attribute.Private;
    metadata: Schema.Attribute.JSON;
    moneda: Schema.Attribute.String & Schema.Attribute.DefaultTo<'COP'>;
    nombre: Schema.Attribute.String & Schema.Attribute.Required;
    notas_moderacion: Schema.Attribute.Text;
    origen: Schema.Attribute.Enumeration<
      [
        'iwage_naturaleza',
        'iwage_tierras',
        'iwage_meliponas',
        'iwage_cafe',
        'iwage_gestion',
        'iwage_granja',
        'iwage_complementos',
        'marca_personal',
        'espacios_plus',
        'formacion_aliado',
      ]
    > &
      Schema.Attribute.Required;
    origen_id: Schema.Attribute.String;
    origen_slug: Schema.Attribute.String;
    precio_base: Schema.Attribute.Decimal;
    publishedAt: Schema.Attribute.DateTime;
    requiere_pago: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<true>;
    slug: Schema.Attribute.UID<'nombre'>;
    tipo: Schema.Attribute.Enumeration<
      [
        'experiencia',
        'paquete',
        'propiedad_visita',
        'propiedad_estancia',
        'producto',
        'servicio',
        'taller',
        'consulta_gratuita',
        'pedido_cafe',
        'polinizacion',
        'modelo_vivienda',
        'complemento',
      ]
    > &
      Schema.Attribute.Required;
    tipo_disponibilidad: Schema.Attribute.Enumeration<
      [
        'slot_horario',
        'fecha_completa',
        'rango_fechas',
        'inmediato',
        'bajo_consulta',
      ]
    > &
      Schema.Attribute.DefaultTo<'slot_horario'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    url_publica: Schema.Attribute.String;
  };
}

export interface ApiReservaAcompanamientoReservaAcompanamiento
  extends Struct.CollectionTypeSchema {
  collectionName: 'reservas_acompanamiento';
  info: {
    description: 'Agenda transversal por prestador con cobertura por derecho preadquirido y sin segundo cobro (KH-11.5)';
    displayName: 'Reserva de Acompa\u00F1amiento Prepagada';
    pluralName: 'reservas-acompanamiento';
    singularName: 'reserva-acompanamiento';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    aliado_reservas_id: Schema.Attribute.String;
    atribucion_economica_json: Schema.Attribute.JSON;
    autor_id: Schema.Attribute.String;
    beneficiario_subject_key: Schema.Attribute.String &
      Schema.Attribute.Required;
    buffer_antes_min: Schema.Attribute.Integer &
      Schema.Attribute.SetMinMax<
        {
          min: 0;
        },
        number
      > &
      Schema.Attribute.DefaultTo<0>;
    buffer_despues_min: Schema.Attribute.Integer &
      Schema.Attribute.SetMinMax<
        {
          min: 0;
        },
        number
      > &
      Schema.Attribute.DefaultTo<0>;
    cobertura: Schema.Attribute.Enumeration<['derecho_preadquirido']> &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'derecho_preadquirido'>;
    codigo: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    componente_id: Schema.Attribute.String;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    derecho_id: Schema.Attribute.String & Schema.Attribute.Required;
    estado: Schema.Attribute.Enumeration<
      [
        'confirmada',
        'reprogramada',
        'cancelada_beneficiario',
        'cancelada_especialista',
        'no_show',
        'prestada',
        'cerrada_ausente',
      ]
    > &
      Schema.Attribute.DefaultTo<'confirmada'>;
    eventos_outbox_json: Schema.Attribute.JSON;
    fecha_compra_iso: Schema.Attribute.DateTime;
    fin_iso: Schema.Attribute.DateTime & Schema.Attribute.Required;
    importe_cobrar_minor: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<0>;
    inicio_iso: Schema.Attribute.DateTime & Schema.Attribute.Required;
    linea_id: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::reserva-acompanamiento.reserva-acompanamiento'
    > &
      Schema.Attribute.Private;
    marca: Schema.Attribute.String;
    meeting_provider: Schema.Attribute.String;
    meeting_url: Schema.Attribute.String;
    metadata_json: Schema.Attribute.JSON;
    modalidad: Schema.Attribute.String & Schema.Attribute.DefaultTo<'virtual'>;
    moneda: Schema.Attribute.String & Schema.Attribute.DefaultTo<'COP'>;
    motivo_cierre: Schema.Attribute.Text;
    operacion_id: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    orden_id: Schema.Attribute.String;
    periodo_liquidable: Schema.Attribute.String;
    politica_economica_json: Schema.Attribute.JSON;
    prestada_at: Schema.Attribute.DateTime;
    prestador_operativo_id: Schema.Attribute.String & Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    recurso_slug: Schema.Attribute.String & Schema.Attribute.Required;
    sku_id: Schema.Attribute.String;
    unidad_consumida: Schema.Attribute.Integer &
      Schema.Attribute.SetMinMax<
        {
          min: 1;
        },
        number
      >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    valor_economico_atribuido_minor: Schema.Attribute.Integer &
      Schema.Attribute.DefaultTo<0>;
    version_monotonica: Schema.Attribute.Integer &
      Schema.Attribute.SetMinMax<
        {
          min: 1;
        },
        number
      > &
      Schema.Attribute.DefaultTo<1>;
    zona_horaria: Schema.Attribute.String &
      Schema.Attribute.DefaultTo<'America/Bogota'>;
  };
}

export interface ApiReservaReserva extends Struct.CollectionTypeSchema {
  collectionName: 'reservas';
  info: {
    description: 'Reservas de productos y servicios (pagas y gratuitas)';
    displayName: 'Reserva';
    pluralName: 'reservas';
    singularName: 'reserva';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    cancelada_en: Schema.Attribute.DateTime;
    cantidad_personas: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<1>;
    cliente: Schema.Attribute.Relation<'manyToOne', 'api::cliente.cliente'>;
    codigo: Schema.Attribute.UID;
    confirmada_en: Schema.Attribute.DateTime;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    disponibilidad: Schema.Attribute.Relation<
      'manyToOne',
      'api::disponibilidad.disponibilidad'
    >;
    estado: Schema.Attribute.Enumeration<
      [
        'pendiente_pago',
        'confirmada',
        'completada',
        'cancelada',
        'reembolsada',
        'no_show',
        'expirada',
      ]
    > &
      Schema.Attribute.DefaultTo<'pendiente_pago'>;
    expira_en: Schema.Attribute.DateTime;
    fecha_reserva: Schema.Attribute.Date;
    hora_fin: Schema.Attribute.Time;
    hora_inicio: Schema.Attribute.Time;
    intencion_declarada_slug: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::reserva.reserva'
    > &
      Schema.Attribute.Private;
    mensaje_llegada_enviado_en: Schema.Attribute.DateTime &
      Schema.Attribute.Private;
    mensaje_llegada_error: Schema.Attribute.String & Schema.Attribute.Private;
    mensaje_llegada_estado: Schema.Attribute.Enumeration<
      ['pendiente', 'en_proceso', 'enviado', 'fallido']
    > &
      Schema.Attribute.Private;
    mensaje_llegada_intento_en: Schema.Attribute.DateTime &
      Schema.Attribute.Private;
    metadata: Schema.Attribute.JSON;
    moneda: Schema.Attribute.String & Schema.Attribute.DefaultTo<'COP'>;
    motivo_cancelacion: Schema.Attribute.Text;
    notas_cliente: Schema.Attribute.Text;
    notas_internas: Schema.Attribute.Text;
    orden: Schema.Attribute.Relation<'manyToOne', 'api::orden.orden'>;
    origen_url: Schema.Attribute.String;
    pago: Schema.Attribute.Relation<'oneToOne', 'api::pago.pago'>;
    paquete_slug: Schema.Attribute.String;
    precio_total: Schema.Attribute.Decimal;
    publishedAt: Schema.Attribute.DateTime;
    recurso: Schema.Attribute.Relation<
      'manyToOne',
      'api::recurso-reservable.recurso-reservable'
    >;
    resena_enviada_en: Schema.Attribute.DateTime;
    tipo_reserva: Schema.Attribute.Enumeration<
      ['pagada', 'gratuita', 'bajo_consulta']
    > &
      Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginContentReleasesRelease
  extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_releases';
  info: {
    displayName: 'Release';
    pluralName: 'releases';
    singularName: 'release';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    actions: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::content-releases.release-action'
    >;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::content-releases.release'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    releasedAt: Schema.Attribute.DateTime;
    scheduledAt: Schema.Attribute.DateTime;
    status: Schema.Attribute.Enumeration<
      ['ready', 'blocked', 'failed', 'done', 'empty']
    > &
      Schema.Attribute.Required;
    timezone: Schema.Attribute.String;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginContentReleasesReleaseAction
  extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_release_actions';
  info: {
    displayName: 'Release Action';
    pluralName: 'release-actions';
    singularName: 'release-action';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    contentType: Schema.Attribute.String & Schema.Attribute.Required;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    entryDocumentId: Schema.Attribute.String;
    isEntryValid: Schema.Attribute.Boolean;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::content-releases.release-action'
    > &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    release: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::content-releases.release'
    >;
    type: Schema.Attribute.Enumeration<['publish', 'unpublish']> &
      Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginI18NLocale extends Struct.CollectionTypeSchema {
  collectionName: 'i18n_locale';
  info: {
    collectionName: 'locales';
    description: '';
    displayName: 'Locale';
    pluralName: 'locales';
    singularName: 'locale';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    code: Schema.Attribute.String & Schema.Attribute.Unique;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::i18n.locale'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.SetMinMax<
        {
          max: 50;
          min: 1;
        },
        number
      >;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginReviewWorkflowsWorkflow
  extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_workflows';
  info: {
    description: '';
    displayName: 'Workflow';
    name: 'Workflow';
    pluralName: 'workflows';
    singularName: 'workflow';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    contentTypes: Schema.Attribute.JSON &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'[]'>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::review-workflows.workflow'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    publishedAt: Schema.Attribute.DateTime;
    stageRequiredToPublish: Schema.Attribute.Relation<
      'oneToOne',
      'plugin::review-workflows.workflow-stage'
    >;
    stages: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::review-workflows.workflow-stage'
    >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginReviewWorkflowsWorkflowStage
  extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_workflows_stages';
  info: {
    description: '';
    displayName: 'Stages';
    name: 'Workflow Stage';
    pluralName: 'workflow-stages';
    singularName: 'workflow-stage';
  };
  options: {
    draftAndPublish: false;
    version: '1.1.0';
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    color: Schema.Attribute.String & Schema.Attribute.DefaultTo<'#4945FF'>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::review-workflows.workflow-stage'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String;
    permissions: Schema.Attribute.Relation<'manyToMany', 'admin::permission'>;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    workflow: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::review-workflows.workflow'
    >;
  };
}

export interface PluginUploadFile extends Struct.CollectionTypeSchema {
  collectionName: 'files';
  info: {
    description: '';
    displayName: 'File';
    pluralName: 'files';
    singularName: 'file';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    alternativeText: Schema.Attribute.Text;
    caption: Schema.Attribute.Text;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    ext: Schema.Attribute.String;
    focalPoint: Schema.Attribute.JSON;
    folder: Schema.Attribute.Relation<'manyToOne', 'plugin::upload.folder'> &
      Schema.Attribute.Private;
    folderPath: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    formats: Schema.Attribute.JSON;
    hash: Schema.Attribute.String & Schema.Attribute.Required;
    height: Schema.Attribute.Integer;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::upload.file'
    > &
      Schema.Attribute.Private;
    mime: Schema.Attribute.String & Schema.Attribute.Required;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    previewUrl: Schema.Attribute.Text;
    provider: Schema.Attribute.String & Schema.Attribute.Required;
    provider_metadata: Schema.Attribute.JSON;
    publishedAt: Schema.Attribute.DateTime;
    related: Schema.Attribute.Relation<'morphToMany'>;
    size: Schema.Attribute.Decimal & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    url: Schema.Attribute.Text & Schema.Attribute.Required;
    width: Schema.Attribute.Integer;
  };
}

export interface PluginUploadFolder extends Struct.CollectionTypeSchema {
  collectionName: 'upload_folders';
  info: {
    displayName: 'Folder';
    pluralName: 'folders';
    singularName: 'folder';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    children: Schema.Attribute.Relation<'oneToMany', 'plugin::upload.folder'>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    files: Schema.Attribute.Relation<'oneToMany', 'plugin::upload.file'>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::upload.folder'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    parent: Schema.Attribute.Relation<'manyToOne', 'plugin::upload.folder'>;
    path: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    pathId: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginUsersPermissionsPermission
  extends Struct.CollectionTypeSchema {
  collectionName: 'up_permissions';
  info: {
    description: '';
    displayName: 'Permission';
    name: 'permission';
    pluralName: 'permissions';
    singularName: 'permission';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    action: Schema.Attribute.String & Schema.Attribute.Required;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::users-permissions.permission'
    > &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    role: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.role'
    >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginUsersPermissionsRole
  extends Struct.CollectionTypeSchema {
  collectionName: 'up_roles';
  info: {
    description: '';
    displayName: 'Role';
    name: 'role';
    pluralName: 'roles';
    singularName: 'role';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::users-permissions.role'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 3;
      }>;
    permissions: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::users-permissions.permission'
    >;
    publishedAt: Schema.Attribute.DateTime;
    type: Schema.Attribute.String & Schema.Attribute.Unique;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    users: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::users-permissions.user'
    >;
  };
}

export interface PluginUsersPermissionsUser
  extends Struct.CollectionTypeSchema {
  collectionName: 'up_users';
  info: {
    description: '';
    displayName: 'User';
    name: 'user';
    pluralName: 'users';
    singularName: 'user';
  };
  options: {
    draftAndPublish: false;
    timestamps: true;
  };
  attributes: {
    blocked: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    confirmationToken: Schema.Attribute.String & Schema.Attribute.Private;
    confirmed: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    email: Schema.Attribute.Email &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 6;
      }>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::users-permissions.user'
    > &
      Schema.Attribute.Private;
    password: Schema.Attribute.Password &
      Schema.Attribute.Private &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 6;
      }>;
    provider: Schema.Attribute.String;
    publishedAt: Schema.Attribute.DateTime;
    resetPasswordToken: Schema.Attribute.String & Schema.Attribute.Private;
    role: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.role'
    >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    username: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 3;
      }>;
  };
}

declare module '@strapi/strapi' {
  export namespace Public {
    export interface ContentTypeSchemas {
      'admin::api-token': AdminApiToken;
      'admin::api-token-permission': AdminApiTokenPermission;
      'admin::permission': AdminPermission;
      'admin::role': AdminRole;
      'admin::session': AdminSession;
      'admin::transfer-token': AdminTransferToken;
      'admin::transfer-token-permission': AdminTransferTokenPermission;
      'admin::user': AdminUser;
      'api::aliado.aliado': ApiAliadoAliado;
      'api::cliente.cliente': ApiClienteCliente;
      'api::codigo.codigo': ApiCodigoCodigo;
      'api::configuracion.configuracion': ApiConfiguracionConfiguracion;
      'api::disponibilidad.disponibilidad': ApiDisponibilidadDisponibilidad;
      'api::liquidacion-aliado.liquidacion-aliado': ApiLiquidacionAliadoLiquidacionAliado;
      'api::orden.orden': ApiOrdenOrden;
      'api::pago-evento.pago-evento': ApiPagoEventoPagoEvento;
      'api::pago-revision.pago-revision': ApiPagoRevisionPagoRevision;
      'api::pago.pago': ApiPagoPago;
      'api::recurso-reservable.recurso-reservable': ApiRecursoReservableRecursoReservable;
      'api::reserva-acompanamiento.reserva-acompanamiento': ApiReservaAcompanamientoReservaAcompanamiento;
      'api::reserva.reserva': ApiReservaReserva;
      'plugin::content-releases.release': PluginContentReleasesRelease;
      'plugin::content-releases.release-action': PluginContentReleasesReleaseAction;
      'plugin::i18n.locale': PluginI18NLocale;
      'plugin::review-workflows.workflow': PluginReviewWorkflowsWorkflow;
      'plugin::review-workflows.workflow-stage': PluginReviewWorkflowsWorkflowStage;
      'plugin::upload.file': PluginUploadFile;
      'plugin::upload.folder': PluginUploadFolder;
      'plugin::users-permissions.permission': PluginUsersPermissionsPermission;
      'plugin::users-permissions.role': PluginUsersPermissionsRole;
      'plugin::users-permissions.user': PluginUsersPermissionsUser;
    }
  }
}
