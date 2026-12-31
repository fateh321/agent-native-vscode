/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { getZoomFactor } from '../../../../base/browser/browser.js';
import { $, disposableWindowInterval, registerExternalFocusChecker } from '../../../../base/browser/dom.js';
import { StandardKeyboardEvent } from '../../../../base/browser/keyboardEvent.js';
import { CodeWindow } from '../../../../base/browser/window.js';
import { disposableTimeout } from '../../../../base/common/async.js';
import { encodeBase64 } from '../../../../base/common/buffer.js';
import { Disposable, DisposableStore, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { IBrowserViewPermissionRequestEvent } from '../../../../platform/browserView/common/browserView.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { ILogService } from '../../../../platform/log/common/log.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { BrowserEditorInput } from '../common/browserEditorInput.js';
import { IBrowserViewModel, IBrowserViewWorkbenchService } from '../common/browserView.js';
import { BrowserEditor } from './browserEditor.js';
import { BrowserPermissionsFeature } from './features/browserPermissionsFeature.js';
import { BrowserOverlayManager } from './overlayManager.js';
import { focusWebContentsViewContainer } from './webContentsViewHost.js';

/** Where a chat wants its ChatGPT page, in the chat's own coordinates. `live` is off while the chat moves or covers the gap. */
interface IPlacement {
	readonly url: string;
	readonly left: number;
	readonly top: number;
	readonly width: number;
	readonly height: number;
	readonly radius: number;
	readonly live: boolean;
}

/** What the chat is told: the page is shown, is not shown (it draws the last picture), sits in its own tab, is shown by another chat, or is not open in this window. */
type PageState = 'live' | 'still' | 'elsewhere' | 'other' | 'missing';

interface IChatWebview {
	readonly element: HTMLElement | undefined;
	postMessage(message: unknown): Promise<boolean>;
	/** The page took the focus: its chat becomes the active pane, as if the chat itself had been clicked. */
	focused(): void;
}

const chatId = (url: string | undefined) => /^https:\/\/chatgpt\.com\/(?:g\/[\w%-]+\/)?c\/([\w-]{8,100})(?=$|[/?#])/.exec(url ?? '')?.[1];

function placement(message: Record<string, unknown>): IPlacement | undefined {
	const { url, left, top, width, height, radius, live } = message;
	const numbers = [left, top, width, height, radius];
	if (typeof url !== 'string' || !chatId(url) || !numbers.every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 20000)) {
		return undefined;
	}
	return { url, left: left as number, top: top as number, width: width as number, height: height as number, radius: radius as number, live: live === true };
}

/**
 * Shows the page of an open ChatGPT tab inside a Library chat: the native page is laid over a gap the chat keeps free.
 * The page stays the tab's own. As soon as the tab itself is on screen, the chat lets go of it.
 */
export class LibraryLivePage extends Disposable {

	/** The chat that has each page. A page is in one place only: the chat that asked for it last. */
	private static readonly holders = new Map<BrowserEditorInput, LibraryLivePage>();
	private static readonly waiting = new Set<LibraryLivePage>();

	private wanted: IPlacement | undefined;
	private input: BrowserEditorInput | undefined;
	private model: IBrowserViewModel | undefined;
	private state: PageState | undefined;
	private laidOut = '';
	private attaching = 0;
	/** The chat has just asked for the page to be shown, as opposed to a change around it. */
	private asked = false;
	/** Another chat took the page from this one. */
	private outranked = false;

	private readonly container = $('div.library-live-page');
	private readonly page = this._register(new DisposableStore());
	private readonly watch = this._register(new MutableDisposable());
	private readonly later = this._register(new MutableDisposable());
	private readonly recheck = this._register(new MutableDisposable());
	private overlays: BrowserOverlayManager | undefined;

	constructor(
		private readonly webview: IChatWebview,
		private readonly targetWindow: CodeWindow,
		@IBrowserViewWorkbenchService private readonly browserViews: IBrowserViewWorkbenchService,
		@IEditorService private readonly editorService: IEditorService,
		@IKeybindingService private readonly keybindingService: IKeybindingService,
		@ILogService private readonly logService: ILogService,
	) {
		super();
		this.container.tabIndex = -1;
		this.container.style.cssText = 'position:absolute;pointer-events:none;outline:none;';
		this._register(toDisposable(() => this.container.remove()));
		this._register(this.browserViews.onDidChangeBrowserViews(() => this.sync()));
		this._register(this.editorService.onDidVisibleEditorsChange(() => {
			this.sync();
			// A chat that comes back is made visible a moment later.
			this.later.value = disposableTimeout(() => this.sync(), 200);
		}));
		this._register(registerExternalFocusChecker(() => ({ hasFocus: this.shown && !!this.model?.focused, window: this.shown && this.model?.focused ? this.targetWindow : undefined })));
	}

	private get shown(): boolean {
		return this.state === 'live';
	}

	private get onScreen(): boolean {
		const element = this.webview.element;
		return !!element?.isConnected && this.targetWindow.getComputedStyle(element).visibility !== 'hidden';
	}

	receive(message: unknown): void {
		const { type, action, ...rest } = (message ?? {}) as Record<string, unknown>;
		if (type !== 'libraryPage') {
			return;
		}
		if (action === 'picture') {
			void this.picture();
		} else {
			this.wanted = action === 'place' ? placement(rest) : undefined;
			this.state = undefined; // Every placement is answered, also when nothing changed.
			this.asked = this.wanted?.live === true;
			this.sync();
		}
	}

	private find(url: string): BrowserEditorInput | undefined {
		const id = chatId(url);
		return [...this.browserViews.getKnownBrowserViews().values()].find(input => chatId(input.url) === id);
	}

	private inTab(input: BrowserEditorInput): boolean {
		return this.editorService.visibleEditorPanes.some(pane => pane.input === input);
	}

	/** The part of the window the page takes, or undefined while the chat itself is not on screen. */
	private bounds(): { x: number; y: number; width: number; height: number } | undefined {
		const element = this.webview.element, wanted = this.wanted;
		if (!element || !wanted || !this.onScreen) {
			return undefined;
		}
		const frame = element.getBoundingClientRect();
		const x = frame.left + wanted.left, y = frame.top + wanted.top;
		const inside = wanted.width > 0 && wanted.height > 0 && x >= frame.left - 1 && y >= frame.top - 1 && x + wanted.width <= frame.right + 1 && y + wanted.height <= frame.bottom + 1;
		return inside ? { x, y, width: wanted.width, height: wanted.height } : undefined;
	}

	private sync(): void {
		if (this._store.isDisposed) {
			return;
		}
		const wanted = this.wanted;
		if (!wanted) {
			this.recheck.clear();
			this.release();
			this.state = undefined;
			return;
		}
		const input = this.find(wanted.url);
		if (!input || this.inTab(input)) {
			this.release();
			this.tell(input ? 'elsewhere' : 'missing');
			return;
		}
		const holder = LibraryLivePage.holders.get(input);
		if (holder && holder !== this) {
			// Another chat of the same project shows it. It comes here only when this chat asks again, or when the other one is not to be seen.
			if ((!wanted.live || !this.asked) && (holder.onScreen || !this.onScreen)) {
				this.release();
				this.tell(this.outranked ? 'other' : 'still');
				return;
			}
			holder.yield();
		}
		this.asked = this.outranked = false;
		if (this.input !== input || !this.model) {
			void this.attach(input);
			return;
		}
		if (this.model.error) {
			if (this.model.visible) {
				void this.model.setVisible(false);
			}
			this.tell('missing');
			return;
		}
		const bounds = wanted.live ? this.bounds() : undefined;
		if (!bounds || !this.place(bounds, wanted.radius)) {
			if (this.model.visible) {
				void this.model.setVisible(false);
			}
			this.tell('still');
			return;
		}
		if (!this.model.visible) {
			void this.model.setVisible(true);
			// Hiding took the focus from the page. Its place is the active element only if the user was typing there.
			const targetDocument = this.targetWindow.document;
			if (targetDocument.hasFocus() && targetDocument.activeElement === this.container) {
				void this.model.focus();
			}
		}
		this.tell('live');
	}

	/** Moves the page. False when a menu, a dialog or a notification of the window lies over that place. */
	private place(bounds: { x: number; y: number; width: number; height: number }, radius: number): boolean {
		const zoomFactor = getZoomFactor(this.targetWindow);
		const key = JSON.stringify([bounds, radius, zoomFactor]);
		if (!this.container.isConnected) {
			this.targetWindow.document.body.appendChild(this.container);
		}
		Object.assign(this.container.style, { left: `${bounds.x}px`, top: `${bounds.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });
		if (!this.overlays) {
			this.overlays = this.page.add(new BrowserOverlayManager(this.targetWindow));
			this.page.add(this.overlays.onDidChangeOverlayState(() => this.sync()));
			this.page.add(toDisposable(() => this.overlays = undefined));
		}
		if (this.overlays.getOverlappingOverlays(this.container).length) {
			return false;
		}
		if (key !== this.laidOut) {
			this.laidOut = key;
			void this.model!.layout({ windowId: this.targetWindow.vscodeWindowId, ...bounds, zoomFactor, cornerRadius: radius });
		}
		return true;
	}

	private async attach(input: BrowserEditorInput): Promise<void> {
		this.release();
		const attempt = ++this.attaching;
		this.input = input;
		LibraryLivePage.holders.set(input, this);
		let model: IBrowserViewModel;
		try {
			model = await input.resolve();
		} catch (error) {
			this.logService.error('The ChatGPT page could not be shown in the chat', error);
			if (attempt === this.attaching) {
				this.forget();
				this.tell('missing');
			}
			return;
		}
		if (attempt !== this.attaching || this._store.isDisposed || !this.wanted) {
			return;
		}
		this.model = model;
		this.page.add(model.onWillDispose(() => {
			this.forget();
			this.sync();
		}));
		this.page.add(model.onDidChangeLoadingState(() => this.sync()));
		// The tab hides its page when it goes to the background, which can be after the chat came to the front.
		this.page.add(model.onDidChangeVisibility(({ visible }) => {
			if (!visible && this.shown) {
				this.laidOut = '';
				this.sync();
			}
		}));
		this.page.add(model.onDidChangeFocus(({ focused }) => {
			if (focused && this.shown) {
				focusWebContentsViewContainer(this.container);
				this.webview.focused();
			}
		}));
		this.page.add(model.onDidKeyCommand(event => {
			if (this.shown) {
				this.keybindingService.dispatchEvent(new StandardKeyboardEvent(new KeyboardEvent('keydown', event)), this.container);
			}
		}));
		this.page.add(model.onDidRequestPermission(request => {
			// With the tab on screen, the tab has heard it as well and asks.
			if (this.shown && !this.inTab(input)) {
				void this.ask(input, model, request);
			}
		}));
		// The chat moves with its pane, for which it hears nothing.
		this.watch.value = disposableWindowInterval(this.targetWindow, () => {
			if (this.shown) {
				this.sync();
			}
		}, 150);
		this.sync();
	}

	/** The page wants the microphone or the like. Its tab asks the user, but a tab in the background did not hear the request: it is brought to the front and told. */
	private async ask(input: BrowserEditorInput, model: IBrowserViewModel, request: IBrowserViewPermissionRequestEvent): Promise<void> {
		const pane = await this.editorService.openEditor(input);
		if (pane instanceof BrowserEditor && pane.model === model) {
			pane.getContribution(BrowserPermissionsFeature)?.ask(request);
		}
	}

	/** Lets go of the page. It is hidden, unless its own tab shows it now. */
	private release(): void {
		const { model, input } = this;
		const held = !!input && LibraryLivePage.holders.get(input) === this;
		this.forget();
		if (model && input && !input.isDisposed() && model.visible && !this.inTab(input)) {
			void model.setVisible(false);
		}
		if (held) {
			// It is free again for a chat that had to give it up.
			for (const page of [...LibraryLivePage.waiting]) {
				LibraryLivePage.waiting.delete(page);
				page.outranked = false;
				page.sync();
			}
		}
	}

	/** Another chat takes the page, which stays on screen. */
	private yield(): void {
		this.forget();
		this.outranked = true;
		LibraryLivePage.waiting.add(this);
		this.tell('other');
	}

	private forget(): void {
		if (this.input && LibraryLivePage.holders.get(this.input) === this) {
			LibraryLivePage.holders.delete(this.input);
		}
		this.attaching++;
		this.watch.clear();
		this.page.clear();
		this.model = undefined;
		this.input = undefined;
		this.laidOut = '';
		this.container.remove();
	}

	private tell(state: PageState): void {
		if (this.state !== state) {
			this.state = state;
			void this.webview.postMessage({ type: 'libraryPage', state });
			// A tab that moves to another chat, or comes back to this one, is not announced.
			this.recheck.value = state === 'missing' || state === 'elsewhere' ? disposableWindowInterval(this.targetWindow, () => this.sync(), 1000) : undefined;
		}
	}

	/** The picture the chat shows where the page is while it cannot be shown. */
	private async picture(): Promise<void> {
		const model = this.model;
		if (!model?.visible || !this.shown) {
			return;
		}
		try {
			const picture = await model.captureScreenshot({ quality: 80 });
			if (this.model === model) {
				await this.webview.postMessage({ type: 'libraryPage', picture: `data:image/jpeg;base64,${encodeBase64(picture)}` });
			}
		} catch (error) {
			this.logService.debug('No picture of the ChatGPT page', error);
		}
	}

	override dispose(): void {
		this.wanted = undefined;
		this.recheck.clear();
		LibraryLivePage.waiting.delete(this);
		this.release();
		super.dispose();
	}
}
