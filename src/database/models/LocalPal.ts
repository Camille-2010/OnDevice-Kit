import {Model} from '@nozbe/watermelondb';
import {field, readonly, date} from '@nozbe/watermelondb/decorators';
import type {
  Pal,
  PalCapabilities,
  ParameterDefinition,
  TalentRef,
} from '../../types/pal';
import type {Model as LlamaModel} from '../../utils/types';
import {CompletionParams} from '../../utils/completionTypes';

export default class LocalPal extends Model {
  static table = 'local_pals';

  @field('name') name!: string;
  @field('description') description?: string;
  @field('thumbnail_url') thumbnailUrl?: string;
  @field('system_prompt') systemPrompt!: string;
  @field('original_system_prompt') originalSystemPrompt?: string;
  @field('is_system_prompt_changed') isSystemPromptChanged!: boolean;
  @field('use_ai_prompt') useAIPrompt!: boolean;
  @field('default_model') defaultModel?: string; // JSON stringified
  @field('prompt_generation_model') promptGenerationModel?: string; // JSON stringified
  @field('generating_prompt') generatingPrompt?: string;
  @field('color') color?: string; // JSON stringified [string, string]
  @field('capabilities') capabilities?: string; // JSON stringified PalCapabilities
  @field('parameters') parameters?: string; // JSON stringified Record<string, any>
  @field('parameter_schema') parameterSchema?: string; // JSON stringified ParameterDefinition[]
  @field('source') source!: string; // 'local' | 'palshub'
  @field('palshub_id') palshubId?: string;
  @field('creator_info') creatorInfo?: string; // JSON stringified
  @field('categories') categories?: string; // JSON stringified string[]
  @field('tags') tags?: string; // JSON stringified string[]
  @field('rating') rating?: number;
  @field('review_count') reviewCount?: number;
  @field('protection_level') protectionLevel?: string;
  @field('price_cents') priceCents?: number;
  @field('is_owned') isOwned?: boolean;
  @field('generation_settings') generationSettings?: string; // JSON stringified
  @field('pact') pact?: string; // JSON stringified { talents: TalentRef[] }
  @field('greeting') greeting?: string; // JSON stringified Pal['greeting']
  @readonly @date('created_at') createdAt!: Date;
  @readonly @date('updated_at') updatedAt!: Date;

  // Helper methods to parse JSON fields
  get defaultModelObject(): LlamaModel | undefined {
    try {
      return this.defaultModel ? JSON.parse(this.defaultModel) : undefined;
    } catch {
      return undefined;
    }
  }

  get promptGenerationModelObject(): LlamaModel | undefined {
    try {
      return this.promptGenerationModel
        ? JSON.parse(this.promptGenerationModel)
        : undefined;
    } catch {
      return undefined;
    }
  }

  get colorArray(): [string, string] | undefined {
    try {
      return this.color ? JSON.parse(this.color) : undefined;
    } catch {
      return undefined;
    }
  }

  get capabilitiesObject(): PalCapabilities {
    try {
      const parsed = JSON.parse(this.capabilities || '{}');
      // 形状校验：DB 里可能是数组/字符串（迁移残留），直接当对象用会让
      // 下游 `capabilities.vision` 之类的读取静默失效或抛错。
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as PalCapabilities)
        : {};
    } catch {
      return {};
    }
  }

  get parametersObject(): Record<string, any> {
    try {
      const parsed = JSON.parse(this.parameters || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, any>)
        : {};
    } catch {
      return {};
    }
  }

  get parameterSchemaArray(): ParameterDefinition[] {
    try {
      const parsed = JSON.parse(this.parameterSchema || '[]');
      return Array.isArray(parsed) ? (parsed as ParameterDefinition[]) : [];
    } catch {
      return [];
    }
  }

  get creatorInfoObject(): Pal['creator_info'] | undefined {
    try {
      return this.creatorInfo ? JSON.parse(this.creatorInfo) : undefined;
    } catch {
      return undefined;
    }
  }

  get categoriesArray(): string[] {
    try {
      const parsed = JSON.parse(this.categories || '[]');
      return Array.isArray(parsed) ? (parsed as string[]) : [];
    } catch {
      return [];
    }
  }

  get tagsArray(): string[] {
    try {
      const parsed = JSON.parse(this.tags || '[]');
      return Array.isArray(parsed) ? (parsed as string[]) : [];
    } catch {
      return [];
    }
  }

  get pactObject(): {talents: TalentRef[]} | undefined {
    try {
      const parsed = this.pact ? JSON.parse(this.pact) : undefined;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return undefined;
      }
      // talents 不是数组说明这条 pact 已经坏了，按「没有 pact」处理，
      // 不要交给下游 `.map` 崩在渲染里。
      if (!Array.isArray(parsed.talents)) {
        return undefined;
      }
      return {talents: parsed.talents as TalentRef[]};
    } catch {
      return undefined;
    }
  }

  get greetingObject(): Pal['greeting'] {
    try {
      return this.greeting ? JSON.parse(this.greeting) : undefined;
    } catch {
      return undefined;
    }
  }

  get generationSettingsObject(): Record<string, unknown> | undefined {
    try {
      return this.generationSettings
        ? JSON.parse(this.generationSettings)
        : undefined;
    } catch {
      return undefined;
    }
  }

  get completionSettingsObject(): CompletionParams | undefined {
    try {
      const settings = this.generationSettings
        ? JSON.parse(this.generationSettings)
        : undefined;

      // Validate that the settings object contains completion parameters
      if (settings && typeof settings === 'object') {
        // Import defaultCompletionParams here to avoid circular dependency
        const {
          defaultCompletionParams,
        } = require('../../utils/completionSettingsVersions');

        // Merge with defaults to ensure all required fields are present
        // This is especially important for PalsHub pals that may only have partial settings
        const mergedSettings = {
          ...defaultCompletionParams,
          ...settings,
        };
        return mergedSettings as CompletionParams;
      }
      return undefined;
    } catch (error) {
      console.error('LocalPal: Error parsing completionSettings:', error);
      return undefined;
    }
  }

  // Convert to Pal interface
  toPal(): Pal {
    return {
      type: 'local',
      id: this.id,
      name: this.name || '',
      description: this.description,
      thumbnail_url: this.thumbnailUrl,
      systemPrompt: this.systemPrompt || '',
      originalSystemPrompt: this.originalSystemPrompt,
      isSystemPromptChanged: this.isSystemPromptChanged || false,
      useAIPrompt: this.useAIPrompt || false,
      defaultModel: this.defaultModelObject,
      promptGenerationModel: this.promptGenerationModelObject,
      generatingPrompt: this.generatingPrompt,
      color: this.colorArray,
      capabilities: this.capabilitiesObject,
      parameters: this.parametersObject,
      parameterSchema: this.parameterSchemaArray,
      source: this.source as 'local' | 'palshub',
      palshub_id: this.palshubId,
      creator_info: this.creatorInfoObject,
      categories: this.categoriesArray,
      tags: this.tagsArray,
      rating: this.rating,
      review_count: this.reviewCount,
      protection_level: this.protectionLevel as any,
      price_cents: this.priceCents,
      is_owned: this.isOwned,
      rawPalshubGenerationSettings: this.generationSettingsObject,
      completionSettings: this.completionSettingsObject,
      pact: this.pactObject,
      greeting: this.greetingObject,
      created_at: this.createdAt.toISOString(),
      updated_at: this.updatedAt.toISOString(),
    };
  }

  // Helper to safely stringify JSON fields
  static safeStringify(value: any): string | undefined {
    if (value === null || value === undefined) {
      return undefined; // Preserve null/undefined as undefined in database
    }
    try {
      return JSON.stringify(value);
    } catch {
      return '{}';
    }
  }

  static safeStringifyArray(value: any[]): string {
    try {
      return JSON.stringify(value || []);
    } catch {
      return '[]';
    }
  }
}
