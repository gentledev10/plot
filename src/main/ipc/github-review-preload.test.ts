import type { PlotBridge } from '@shared/ipc';
import { describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
}));
vi.mock('electron', () => electron);

describe('GitHub review preload bridge', () => {
  it('forwards an explicit review through the registered IPC channel', async () => {
    await import('../../preload/index');
    const bridge = electron.contextBridge.exposeInMainWorld.mock.calls[0]?.[1] as PlotBridge;
    const input = {
      ref: { host: 'github.com', owner: 'octocat', repo: 'hello-world', number: 42 },
      commitId: 'b'.repeat(40),
      event: 'APPROVE' as const,
      body: '',
    };
    const response = { ok: true, value: { id: 17 } };
    electron.ipcRenderer.invoke.mockResolvedValue(response);
    await expect(bridge.submitPullRequestReview(input)).resolves.toEqual(response);
    expect(electron.contextBridge.exposeInMainWorld).toHaveBeenCalledWith('plot', bridge);
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith('plot:submitPullRequestReview', input);
  });
});
