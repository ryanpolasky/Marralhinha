import { startPanelFit } from './fitPanels';

test('scrollable short-landscape panels keep their size while other panels scale to fit', () => {
  const { matchMedia, ResizeObserver, MutationObserver } = window;
  const requests = [];
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => requests.push(callback));
  const query = { matches: true, addEventListener: jest.fn() };
  const lobbyQuery = { matches: true, addEventListener: jest.fn() };
  window.matchMedia = (mq) => mq.includes('600px') ? lobbyQuery : query;
  let resized;
  window.ResizeObserver = class {
    constructor(callback) { resized = callback; }
    observe() {}
  };
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.style.width = '400px';
  Object.defineProperty(modal, 'scrollHeight', { value: 600 });
  Object.defineProperty(backdrop, 'clientHeight', { value: 320 });
  backdrop.style.padding = '10px';
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
  const screen = document.createElement('div');
  screen.className = 'screen';
  screen.style.padding = '10px';
  screen.style.setProperty('--lobby-corner-gutter', '52px');
  let screenHeight = 240;
  let screenWidth = 500;
  Object.defineProperty(screen, 'clientHeight', { get: () => screenHeight });
  Object.defineProperty(screen, 'clientWidth', { get: () => screenWidth });
  const lobby = document.createElement('div');
  lobby.className = 'panel lobby';
  const lobbyStyle = document.createElement('style');
  lobbyStyle.textContent = '.screen > .lobby { width: 400px; }';
  document.head.appendChild(lobbyStyle);
  let lobbyHeight = 300;
  Object.defineProperty(lobby, 'offsetHeight', { get: () => lobbyHeight });
  const feed = document.createElement('div');
  feed.className = 'feed lifted';
  let feedHeight = 60;
  Object.defineProperty(feed, 'offsetHeight', { get: () => feedHeight });
  feed.style.marginTop = '10px';
  screen.append(lobby, feed);
  document.body.appendChild(screen);

  window.MutationObserver = class {
    observe() {}
  };
  const addEventListener = jest.spyOn(window, 'addEventListener');
  try {
    startPanelFit();
    requests.shift()();
    expect(modal.style.zoom).toBe('0.5');
    expect(Number(lobby.style.zoom)).toBeCloseTo(218 / 300, 5);

    lobbyHeight = 305;
    resized();
    requests.shift()();
    expect(Number(lobby.style.zoom)).toBeCloseTo(218 / 305, 5);

    lobbyHeight = 300;
    feedHeight = 90;
    resized();
    requests.shift()();
    expect(Number(lobby.style.zoom)).toBeCloseTo(218 / 300, 5);

    modal.style.setProperty('--panel-fit', 'scroll');
    query.addEventListener.mock.calls[0][1]();
    requests.shift()();
    expect(modal.style.zoom).toBe('');

    modal.style.removeProperty('--panel-fit');
    query.addEventListener.mock.calls[0][1]();
    requests.shift()();
    expect(modal.style.zoom).toBe('0.5');

    screenHeight = 400;
    resized();
    requests.shift()();
    expect(Number(lobby.style.zoom)).toBeCloseTo(376 / 400, 5);

    screenWidth = 600;
    resized();
    requests.shift()();
    expect(lobby.style.zoom).toBe('');

    lobbyQuery.matches = false;
    lobbyQuery.addEventListener.mock.calls[0][1]();
    requests.shift()();
    expect(lobby.style.zoom).toBe('');
  } finally {
    const resize = addEventListener.mock.calls.find(([type]) => type === 'resize');
    if (resize) window.removeEventListener(...resize);
    addEventListener.mockRestore();
    window.requestAnimationFrame.mockRestore();
    window.matchMedia = matchMedia;
    window.ResizeObserver = ResizeObserver;
    window.MutationObserver = MutationObserver;
    backdrop.remove();
    screen.remove();
    lobbyStyle.remove();
  }
});
