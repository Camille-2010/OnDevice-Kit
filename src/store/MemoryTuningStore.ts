import {makeAutoObservable, runInAction} from 'mobx';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {makePersistable} from 'mobx-persist-store';

import {IdleSlot, setIdleMinutes} from '../services/modelMemory/idleRelease';

/**
 * 本地模型的「闲置自动释放」设置。
 *
 * 值 = 分钟数，0 表示不释放。
 *
 * 只有**语音合成**在设置页里给了入口：它是唯一「用户高频用到、又会在
 * 后台长期占着几百 MB」的功能，值得让用户自己决定留不留。另外三套
 * （变声 / 语音克隆 / 超分）不会连着做几十次，直接按默认 5 分钟自动
 * 释放即可，多摆一排开关只会让内存页变长。
 *
 * 对话模型不在这里管（模型加载页的 useAutoRelease 负责），两处不重叠。
 */
class MemoryTuningStore {
  ttsIdleMinutes: number = 0;
  rvcIdleMinutes: number = 5;
  gsvIdleMinutes: number = 5;
  superResIdleMinutes: number = 5;

  constructor() {
    makeAutoObservable(this, {}, {autoBind: true});

    // 先把默认值推给调度器，保证在 AsyncStorage 回填完成之前
    // 释放逻辑也有一份确定的行为（回填后再覆盖一次）。
    this.apply();

    makePersistable(this, {
      name: 'MemoryTuningStore',
      properties: [
        'ttsIdleMinutes',
        'rvcIdleMinutes',
        'gsvIdleMinutes',
        'superResIdleMinutes',
      ],
      storage: AsyncStorage,
    })
      .then(() => {
        runInAction(() => {
          this.apply();
        });
      })
      .catch(err => {
        console.warn('[MemoryTuningStore] hydrate failed:', err);
      });
  }

  private setMinutes(slot: IdleSlot, value: number) {
    const normalized = Number.isFinite(value) && value > 0 ? value : 0;
    setIdleMinutes(slot, normalized);
    return normalized;
  }

  /** 把当前设置同步给调度器（hydration 与每次修改后都要走一遍）。 */
  private apply() {
    this.setMinutes('tts', this.ttsIdleMinutes);
    this.setMinutes('rvc', this.rvcIdleMinutes);
    this.setMinutes('gsv', this.gsvIdleMinutes);
    this.setMinutes('superres', this.superResIdleMinutes);
  }

  setTtsIdleMinutes(value: number) {
    this.ttsIdleMinutes = this.setMinutes('tts', value);
  }

}

export const memoryTuningStore = new MemoryTuningStore();
export type {IdleSlot};
