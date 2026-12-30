import type { TemplateKind } from './types';

/**
 * 第二十四轮：编辑器内 AI 助手的模型接入配置（OpenAI 兼容协议）。
 * 只存在本机偏好里，不写进 .as 工程文件；Key 仅用于本机发请求。
 */
export interface AIConfig {
  /** OpenAI 兼容的 Base URL，如 https://api.deepseek.com/v1（不含 /chat/completions）。 */
  baseUrl: string;
  apiKey: string;
  /** 模型名，如 deepseek-chat / qwen-plus / gpt-4o-mini。 */
  model: string;
}

export const DEFAULT_AI: AIConfig = {
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: 'deepseek-chat',
};

export function normalizeAIConfig(v: Partial<AIConfig> | null | undefined): AIConfig {
  const base = typeof v?.baseUrl === 'string' ? v.baseUrl.trim() : '';
  const key = typeof v?.apiKey === 'string' ? v.apiKey.trim() : '';
  const model = typeof v?.model === 'string' ? v.model.trim() : '';
  return {
    baseUrl: base || DEFAULT_AI.baseUrl,
    apiKey: key,
    model: model || DEFAULT_AI.model,
  };
}

/**
 * 本机偏好设置（localStorage，不写入 .as 文档）。
 * 只影响界面与新建流程的默认值，不改变已有工程内容。
 */
export interface AppSettings {
  /** 首页问候语里的显示称呼。 */
  displayName: string;
  /** 首页「新建原型」/ Ctrl+N 使用的默认模板。 */
  defaultTemplate: TemplateKind;
  /** 减少界面动效（给对动画敏感或低配机器用）。 */
  reduceMotion: boolean;
  /** AI 使用说明里 MCP 示例的工作目录。 */
  aiWorkspace: string;
  /** 启动 / 改目录时自动维护该目录的 README.md（只写 README.md 与 AGENTS.md）。 */
  autoSyncReadme: boolean;
  /** 编辑器内 AI 助手的模型接入配置（第二十四轮）。 */
  ai: AIConfig;
}

export const SETTINGS_KEY = 'asoar.settings.v1';

const TEMPLATE_KINDS: TemplateKind[] = ['mobile', 'page', 'web', 'blank'];

export const DEFAULT_SETTINGS: AppSettings = {
  displayName: '李',
  defaultTemplate: 'mobile',
  reduceMotion: false,
  aiWorkspace: 'D:/Asoar/prototypes',
  autoSyncReadme: true,
  ai: { ...DEFAULT_AI },
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const v = JSON.parse(raw) as Partial<AppSettings> | null;
    if (!v || typeof v !== 'object') return { ...DEFAULT_SETTINGS };
    const tpl = TEMPLATE_KINDS.includes(v.defaultTemplate as TemplateKind)
      ? (v.defaultTemplate as TemplateKind)
      : DEFAULT_SETTINGS.defaultTemplate;
    return {
      displayName:
        typeof v.displayName === 'string' && v.displayName.trim()
          ? v.displayName.trim().slice(0, 16)
          : DEFAULT_SETTINGS.displayName,
      defaultTemplate: tpl,
      reduceMotion: v.reduceMotion === true,
      aiWorkspace:
        typeof v.aiWorkspace === 'string' && v.aiWorkspace.trim()
          ? v.aiWorkspace.trim()
          : DEFAULT_SETTINGS.aiWorkspace,
      autoSyncReadme: v.autoSyncReadme !== false,
      ai: normalizeAIConfig(v.ai),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** 通知界面设置已变（例如设置里填好 AI Key 后，AI 面板立即刷新连接状态）。 */
export const SETTINGS_CHANGED_EVENT = 'asoar:settings-changed';

export function broadcastSettingsChanged(): void {
  try {
    window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT));
  } catch {
    // 非浏览器环境忽略。
  }
}

export function saveSettings(next: AppSettings): void {
  try {
    const clean: AppSettings = {
      displayName: next.displayName.trim().slice(0, 16) || DEFAULT_SETTINGS.displayName,
      defaultTemplate: TEMPLATE_KINDS.includes(next.defaultTemplate)
        ? next.defaultTemplate
        : DEFAULT_SETTINGS.defaultTemplate,
      reduceMotion: !!next.reduceMotion,
      aiWorkspace: next.aiWorkspace.trim() || DEFAULT_SETTINGS.aiWorkspace,
      autoSyncReadme: next.autoSyncReadme !== false,
      ai: normalizeAIConfig(next.ai),
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(clean));
  } catch {
    // 隐私模式 / 配额满：偏好设置只是便利项，失败不影响使用。
  }
}

/** 把需要落到 DOM 的设置应用到根节点。 */
export function applySettings(s: AppSettings): void {
  try {
    document.documentElement.classList.toggle('as-reduce-motion', !!s.reduceMotion);
  } catch {
    // 非浏览器环境（脚本验证）忽略。
  }
}

export const TEMPLATE_LABEL: Record<TemplateKind, string> = {
  mobile: '移动端 App（390 × 844）',
  page: '网页页面（无限画布）',
  web: 'Web 后台（1440 × 1024）',
  blank: '空白画布',
};