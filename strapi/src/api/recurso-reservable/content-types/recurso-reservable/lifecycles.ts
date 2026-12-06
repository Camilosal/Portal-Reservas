import { errors } from '@strapi/utils';
import {
  suggestEcosystemClassification,
  validateEcosystemClassificationInvariant,
} from '../../../../utils/ecosistema-classifier';

const { ValidationError } = errors;

export default {
  async beforeCreate(event: any) {
    const data = event?.params?.data;
    if (!data || typeof data !== 'object') return;

    const validation = validateEcosystemClassificationInvariant(data, { requireExplicit: false });
    if (!validation.ok) {
      throw new ValidationError(validation.error || 'clasificacion_ecosistema inválida');
    }
    if (!data.clasificacion_ecosistema && validation.clasificacion_ecosistema) {
      data.clasificacion_ecosistema = validation.clasificacion_ecosistema;
    }
  },

  async beforeUpdate(event: any) {
    const data = event?.params?.data;
    if (!data || typeof data !== 'object') return;

    const touchesClassificationOrLink =
      data.clasificacion_ecosistema !== undefined ||
      data.tipo !== undefined ||
      data.origen !== undefined ||
      data.url_publica !== undefined ||
      data.metadata !== undefined;

    if (!touchesClassificationOrLink) return;

    let existing: Record<string, unknown> = {};
    const where = event?.params?.where;
    if (where && typeof where === 'object') {
      existing =
        (await strapi.db
          .query('api::recurso-reservable.recurso-reservable')
          .findOne({ where })) || {};
    }

    const merged = { ...existing, ...data };
    if (!merged.clasificacion_ecosistema) {
      merged.clasificacion_ecosistema = suggestEcosystemClassification(merged);
      if (data.clasificacion_ecosistema === undefined) {
        data.clasificacion_ecosistema = merged.clasificacion_ecosistema;
      }
    }

    const validation = validateEcosystemClassificationInvariant(merged, { requireExplicit: false });
    if (!validation.ok) {
      throw new ValidationError(validation.error || 'clasificacion_ecosistema inválida');
    }
  },
};
