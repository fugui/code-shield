import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import AuditingWorkspace from './AuditingWorkspace';
import { ToastProvider } from './Toast';
import { resetAIFixURLCache } from '../utils/reportUtils';
import { Finding } from './AuditingWorkspace';

const template = 'https://starmind-dev.sicarrier.com/shield-fix/fixdefect?id={defect_id}';

const baseFinding: Finding = {
  id: 43935,
  repo_url: 'https://code.example.com/group/repo.git',
  repo_branch: 'release/1.2',
  title: 'Potential null pointer dereference',
  category: '内存安全',
  file_path: 'src/example.cpp',
  line_number: '42',
  severity: '严重',
  status: 'open',
  detail: 'The pointer may be null.',
  hunter_claim: 'The pointer can be null on the concurrent cleanup path.',
  challenger_arg: 'The caller performs a null guard before invoking this function.',
  judge_verdict: 'Judge confirms the concurrent cleanup path lacks protection.',
  trigger_line: 'diskLoop->stop()',
  scope_symbol: 'ControlZone::stop',
};

function jsonResponse(body: unknown, ok = true) {
  return {
    ok,
    json: async () => body,
  };
}

function renderWorkspace(governanceMode: 'full_ledger' | 'entity_assessment' = 'full_ledger', isOpen = true) {
  return render(
    <ToastProvider>
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/analysis/coredump',
            search: '?repoId=32&findingId=43935',
          },
        ]}
      >
        <AuditingWorkspace
          isOpen={isOpen}
          onClose={() => {}}
          repoId={32}
          repoName="example-repo"
          apiPrefix="/api/analysis/coredump"
          workspaceType="coredump"
          governanceMode={governanceMode}
        />
      </MemoryRouter>
    </ToastProvider>
  );
}

const mockUsers = [
  { id: 1, name: 'Tester', employee_id: 'E001', username: 'tester' },
  { id: 2, name: 'Alice', employee_id: 'E002', username: 'alice' },
  { id: 3, name: 'Bob', employee_id: 'E003', username: 'bob' },
];

function mockWorkspaceFetch(finding: Finding, includeFixURL = true) {
  let configRequested = false;
  let currentFinding: Finding = { ...finding };
  const patchPayloads: Array<Record<string, unknown>> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input.toString();
    if (url.includes('/api/me')) {
      return jsonResponse(mockUsers[0]);
    }
    if (url.includes('/api/users')) {
      const parsed = new URL(url, 'http://localhost');
      const idParam = parsed.searchParams.get('id');
      const searchParam = (parsed.searchParams.get('search') || '').trim().toLowerCase();
      let items = mockUsers;
      if (idParam) {
        items = mockUsers.filter(u => String(u.id) === idParam);
      } else if (searchParam) {
        items = mockUsers.filter(
          u =>
            u.name.toLowerCase().includes(searchParam) ||
            u.employee_id.toLowerCase().includes(searchParam) ||
            u.username.toLowerCase().includes(searchParam),
        );
      }
      return jsonResponse({ items, total: items.length });
    }
    if (url.includes('/api/tasks?')) {
      return jsonResponse({ items: [] });
    }
    if (url.includes('/api/config/frontend')) {
      configRequested = true;
      return jsonResponse({
        ai_fix: includeFixURL ? { fix_url: template } : undefined,
      });
    }
    if (url.includes('/api/analysis/coredump/findings?')) {
      return jsonResponse({
        items: [currentFinding],
        total: 1,
        page: 1,
        page_size: 10,
      });
    }
    if (url.includes('/api/analysis/coredump/findings/') && init?.method === 'PATCH') {
      const payload = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
      patchPayloads.push(payload);
      const nextAssigneeId =
        payload.assignee_id === null || payload.assignee_id === undefined
          ? null
          : Number(payload.assignee_id);
      const nextAssignee = nextAssigneeId
        ? mockUsers.find(u => u.id === nextAssigneeId)
        : undefined;
      currentFinding = {
        ...currentFinding,
        status: typeof payload.status === 'string' ? payload.status : currentFinding.status,
        assignee_id: nextAssigneeId,
        assignee: nextAssignee ? { id: nextAssignee.id, name: nextAssignee.name } : undefined,
      };
      return jsonResponse(currentFinding);
    }
    return jsonResponse({ error: 'not found' }, false);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, isConfigRequested: () => configRequested, patchPayloads };
}

describe('AuditingWorkspace AI fix action', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    resetAIFixURLCache();
  });

  it('opens the configured single-defect URL for a fixable finding', async () => {
    mockWorkspaceFetch(baseFinding);
    renderWorkspace();

    const action = await screen.findByTitle('使用 AI 修复该缺陷；不会改变当前流转状态');
    await waitFor(() => expect(action.getAttribute('href')).toBe(
      'https://starmind-dev.sicarrier.com/shield-fix/fixdefect?id=43935'
    ));
    expect(action.getAttribute('target')).toBe('_blank');
    expect(action.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('disables the action for a non-fixable finding', async () => {
    mockWorkspaceFetch({ ...baseFinding, status: 'resolved' });
    renderWorkspace();

    const action = await screen.findByTitle('当前缺陷状态不可修复');
    await waitFor(() => expect(screen.getByText('❌ Potential null pointer dereference')).toBeTruthy());
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(action.getAttribute('href')).toBeNull();
  });

  it('hides the action in entity assessment mode', async () => {
    const { isConfigRequested } = mockWorkspaceFetch(baseFinding);
    renderWorkspace('entity_assessment');

    await waitFor(() => expect(screen.getByText('❌ Potential null pointer dereference')).toBeTruthy());
    expect(screen.queryByText('🤖 AI修复')).toBeNull();
    expect(isConfigRequested()).toBe(false);
  });
});

describe('AuditingWorkspace filter reset', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    resetAIFixURLCache();
  });

  it('resets all dropdown filters when reopened', async () => {
    mockWorkspaceFetch(baseFinding);
    const firstRender = renderWorkspace();
    await firstRender.findByTitle('使用 AI 修复该缺陷；不会改变当前流转状态');
    const [severitySelect, statusSelect, categorySelect] =
      (await screen.findAllByRole('combobox')) as HTMLSelectElement[];

    fireEvent.change(severitySelect, { target: { value: '严重' } });
    fireEvent.change(statusSelect, { target: { value: 'open' } });
    fireEvent.change(categorySelect, { target: { value: '内存安全' } });

    await waitFor(() => {
      expect(severitySelect.value).toBe('严重');
      expect(statusSelect.value).toBe('open');
      expect(categorySelect.value).toBe('内存安全');
    });

    await act(async () => {
      firstRender.rerender(
        <ToastProvider>
          <MemoryRouter initialEntries={[{ pathname: '/analysis/coredump', search: '?repoId=32&findingId=43935' }]}>
            <AuditingWorkspace
              isOpen={false}
              onClose={() => {}}
              repoId={32}
              repoName="example-repo"
              apiPrefix="/api/analysis/coredump"
              workspaceType="coredump"
              governanceMode="full_ledger"
            />
          </MemoryRouter>
        </ToastProvider>
      );
    });
    await act(async () => {
      firstRender.rerender(
        <ToastProvider>
          <MemoryRouter initialEntries={[{ pathname: '/analysis/coredump', search: '?repoId=32&findingId=43935' }]}>
            <AuditingWorkspace
              isOpen
              onClose={() => {}}
              repoId={32}
              repoName="example-repo"
              apiPrefix="/api/analysis/coredump"
              workspaceType="coredump"
              governanceMode="full_ledger"
            />
          </MemoryRouter>
        </ToastProvider>
      );
    });

    await waitFor(() => {
      const reopenedSelects = screen.getAllByRole('combobox') as HTMLSelectElement[];
      expect(reopenedSelects[0].value).toBe('');
      expect(reopenedSelects[1].value).toBe('');
      expect(reopenedSelects[2].value).toBe('');
    });
  });
});

describe('AuditingWorkspace debate evidence', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    resetAIFixURLCache();
  });

  it('shows Hunter first and keeps Challenger evidence visible', async () => {
    mockWorkspaceFetch(baseFinding);
    renderWorkspace();
    const hunterClaim = baseFinding.hunter_claim ?? '';
    const challengerArg = baseFinding.challenger_arg ?? '';

    expect(await screen.findByText('📌 缺陷机理与成因剖析')).toBeTruthy();
    expect(screen.getByText(hunterClaim)).toBeTruthy();
    fireEvent.click(screen.getByText('🛡️ AI 智能体仲裁与对抗事实链'));
    expect(screen.getByText('⚖️ Challenger (对抗辩护论证与抗辩证据):')).toBeTruthy();
    expect(screen.getByText(challengerArg)).toBeTruthy();
  });
});

describe('AuditingWorkspace source link', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    resetAIFixURLCache();
  });

  it('opens the finding source using repo metadata', async () => {
    mockWorkspaceFetch(baseFinding);
    renderWorkspace();

    const sourceLink = await screen.findByTitle('在代码仓中查看源码');
    expect(sourceLink.getAttribute('href')).toBe(
      'https://code.example.com/group/repo.git/files?ref=release%2F1.2&filePath=src%2Fexample.cpp&isFile=true#L42'
    );
    expect(sourceLink.getAttribute('target')).toBe('_blank');
    expect(sourceLink.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('prefers repo.http_url over SSH repo.url when both exist', async () => {
    const findingWithBothUrls: Finding = {
      ...baseFinding,
      repo_url: undefined,
      repo: {
        id: 32,
        name: 'example-repo',
        url: 'git@ssh.internal:group/repo.git',
        http_url: 'https://web.example.com/group/repo',
        branch: 'release/1.2',
      },
    };
    mockWorkspaceFetch(findingWithBothUrls);
    renderWorkspace();

    const sourceLink = await screen.findByTitle('在代码仓中查看源码');
    expect(sourceLink.getAttribute('href')).toBe(
      'https://web.example.com/group/repo/files?ref=release%2F1.2&filePath=src%2Fexample.cpp&isFile=true#L42'
    );
  });

  it('does not render a source link without repository metadata', async () => {
    const findingWithoutRepo: Finding = {
      ...baseFinding,
      repo_url: undefined,
      repo_branch: undefined,
    };
    mockWorkspaceFetch(findingWithoutRepo);
    renderWorkspace();

    await screen.findByText('📌 缺陷机理与成因剖析');
    expect(screen.queryByTitle('在代码仓中查看源码')).toBeNull();
  });
});

describe('AuditingWorkspace assignee selector', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    resetAIFixURLCache();
  });

  it('defaults unassigned finding to current user and stays cleared after clicking clear button', async () => {
    mockWorkspaceFetch(baseFinding);
    renderWorkspace();

    const trigger = await screen.findByRole('button', { name: /Tester/ });
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');

    const clearBtn = screen.getByRole('button', { name: '清空' });
    fireEvent.click(clearBtn);

    await waitFor(() => {
      expect(screen.getByText('未指派（点击选择处理人）')).toBeTruthy();
    });
    // Ensure effect does not re-fill Tester back on subsequent renders
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    expect(screen.getByText('未指派（点击选择处理人）')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '清空' })).toBeNull();
  });

  it('allows switching directly to another member without clearing first and submits assignee_id', async () => {
    const { patchPayloads } = mockWorkspaceFetch(baseFinding);
    renderWorkspace();

    const trigger = await screen.findByRole('button', { name: /Tester/ });
    fireEvent.click(trigger);

    const searchInput = await screen.findByLabelText('搜索成员');
    fireEvent.change(searchInput, { target: { value: 'Alice' } });

    const aliceOption = await screen.findByRole('option', { name: /Alice/ });
    fireEvent.click(aliceOption);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Alice/ })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '缺陷流转' }));

    await waitFor(() => {
      expect(patchPayloads).toHaveLength(1);
    });
    expect(patchPayloads[0]).toMatchObject({
      status: 'open',
      assignee_id: 2,
    });
  });

  it('submits assignee_id: null when unassigned and keeps unassigned state after save', async () => {
    const { patchPayloads } = mockWorkspaceFetch(baseFinding);
    renderWorkspace();

    const trigger = await screen.findByRole('button', { name: /Tester/ });
    fireEvent.click(trigger);

    const unassignBtn = await screen.findByRole('button', { name: '设为未指派' });
    fireEvent.click(unassignBtn);

    await waitFor(() => {
      expect(screen.getByText('未指派（点击选择处理人）')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '缺陷流转' }));

    await waitFor(() => {
      expect(patchPayloads).toHaveLength(1);
    });
    expect(patchPayloads[0].assignee_id).toBeNull();

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    expect(screen.getByText('未指派（点击选择处理人）')).toBeTruthy();
  });

  it('supports keyboard navigation (ArrowDown/Enter/Escape) without submitting parent form', async () => {
    const { patchPayloads } = mockWorkspaceFetch(baseFinding);
    renderWorkspace();

    const trigger = await screen.findByRole('button', { name: /Tester/ });
    fireEvent.click(trigger);

    await screen.findByRole('option', { name: /Alice/ });
    const searchInput = screen.getByLabelText('搜索成员');
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Alice/ })).toBeTruthy();
    });
    expect(patchPayloads).toHaveLength(0);

    // Reopen and press Escape to close while preserving Alice
    fireEvent.click(screen.getByRole('button', { name: /Alice/ }));
    const reopenedInput = await screen.findByLabelText('搜索成员');
    fireEvent.keyDown(reopenedInput, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByLabelText('搜索成员')).toBeNull();
    });
    expect(screen.getByRole('button', { name: /Alice/ })).toBeTruthy();
  });
});
