/**
 * Contrato Provider Strategy del servicio de traducción.
 *
 * `translateBatch` es opcional: si existe, el servicio lo prefiere sobre el
 * pool de concurrencia por texto. Su contrato (cuando se implementa): una
 * traducción por texto de entrada, EN ORDEN de entrada; '' si un item falla.
 * Solo se lanza cuando falla la request completa.
 */
import type { AppConfig, ConnectionTestResult } from '~/core/domain';

export interface ProviderStrategy {
  translateWord(
    word: string,
    context: string,
    sourceLang: string,
    targetLang: string,
    config: AppConfig,
  ): Promise<string>;
  translatePhrase(
    text: string,
    sourceLang: string,
    targetLang: string,
    config: AppConfig,
    context?: string,
  ): Promise<string>;
  translateBatch?(
    texts: string[],
    sourceLang: string,
    targetLang: string,
    config: AppConfig,
  ): Promise<string[]>;
  testConnection(config: AppConfig): Promise<ConnectionTestResult>;
}
