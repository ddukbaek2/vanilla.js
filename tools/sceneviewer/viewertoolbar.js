//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { ViewMode } from "./scenedocument.js";
import { readList } from "./scenedata.js";
import { closePopup, createButton, createElement, NumberField, openMenu, readShortcutText, SelectField, setPressed } from "./viewercontrols.js";
import { createIcon } from "./viewericon.js";
import { readViewerText } from "./viewertext.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const TOOL_LIST = [["look", "Q"], ["move", "W"], ["rotate", "E"], ["scale", "R"], ["terrain", "B"], ["foliage", "P"]];
const FREE_VIEW = "";


//==============================================================================
// 위의 메뉴와 도구 막대.
//==============================================================================
export class ViewerToolbar {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { object } */ #viewer; // SceneViewer. (executeCommand, readMenus, getDocument, getViewport, isEditing)
	/** @private @type { HTMLElement } */ #element;
	/** @private @type { HTMLElement } */ #titleElement;
	/** @private @type { HTMLElement } */ #viewBarElement;
	/** @private @type { Array<Function> } */ #refreshList;

	constructor(viewer) {
		this.#viewer = viewer;
		this.#refreshList = [];
		this.#titleElement = createElement("div", "documentTitle");
		this.#element = createElement("header", "topBar", {}, [this.#createMenuRow(), this.#createToolRow()]);
		this.#viewBarElement = this.#createViewBar();
	}

	getElement() {
		return this.#element;
	}

	//==============================================================================
	// 씬 화면 위에 뜨는 칸. (카메라와 보기 방식)
	//==============================================================================
	getViewBarElement() {
		return this.#viewBarElement;
	}

	refresh() {
		this.#refreshList.forEach((refresh) => refresh());
	}

	//==============================================================================
	// 메뉴 줄.
	//==============================================================================
	#createMenuRow() {
		const viewer = this.#viewer;
		const menuBar = createElement("nav", "menuBar", { "aria-label": readViewerText("menu") });
		let openedIndex = -1;
		const buttonList = viewer.readMenus().map((menu, index) => {
			const button = createElement("button", "menuButton", { type: "button", "aria-haspopup": "menu", "data-popup-owner": true, "data-menu": menu.name, text: readViewerText(menu.name) });
			const open = () => {
				openMenu(viewer.readMenus()[index].itemList, button.getBoundingClientRect(), { closed: () => {
					button.classList.remove("isOpen");
					openedIndex = -1;
				} });
				openedIndex = index;
				button.classList.add("isOpen");
			};
			button.addEventListener("click", () => openedIndex === index ? closePopup() : open());
			button.addEventListener("pointerenter", (pointerEvent) => {
				if (openedIndex >= 0 && openedIndex !== index && pointerEvent.pointerType !== "touch") {
					open();
				}
			});
			return button;
		});
		const wholeButton = createButton({ icon: "menu", title: readViewerText("menu"), className: "wholeMenuButton", click: () => {
			openMenu(viewer.readMenus().flatMap((menu, index) => index > 0 ? [null, ...menu.itemList] : menu.itemList), wholeButton.getBoundingClientRect());
		} });
		wholeButton.setAttribute("data-popup-owner", "");
		menuBar.append(wholeButton, ...buttonList);
		const editButton = createElement("button", "modeButton", { type: "button", onclick: () => viewer.executeCommand("mode.edit") }, [createIcon("edit", 14), createElement("span", "", { text: readViewerText("modeEdit") })]);
		const viewButton = createElement("button", "modeButton", { type: "button", onclick: () => viewer.executeCommand("mode.view") }, [createIcon("view", 14), createElement("span", "", { text: readViewerText("modeView") })]);
		const saveButton = createButton({ icon: "save", text: readViewerText("save"), title: `${readViewerText("save")} (${readShortcutText("Ctrl+S")})`, className: "saveButton", click: () => viewer.executeCommand("save") });
		this.#refreshList.push(() => {
			setPressed(editButton, viewer.isEditing());
			setPressed(viewButton, !viewer.isEditing());
			const isDirty = viewer.getDocument().isDirty();
			saveButton.classList.toggle("isDirty", isDirty);
			const name = viewer.readSceneName();
			this.#titleElement.replaceChildren(createElement("strong", "", { text: name }), ...(isDirty ? [createElement("span", "dirtyMark", { text: readViewerText("unsaved") })] : []));
			System.document.title = (isDirty ? "* " : "") + name + " - " + readViewerText("appName");
		});
		return createElement("div", "menuRow", {}, [createElement("div", "brand", {}, [createIcon("scene", 17), createElement("span", "", { text: readViewerText("appName") })]), menuBar, this.#titleElement, createElement("div", "modeSwitch", { role: "group", "aria-label": readViewerText("mode") }, [viewButton, editButton]), saveButton]);
	}

	//==============================================================================
	// 도구 줄.
	//==============================================================================
	#createToolRow() {
		const viewer = this.#viewer;
		const viewport = viewer.getViewport();
		const toolButtonList = TOOL_LIST.map(([name, key]) => createButton({ icon: name, title: `${readViewerText("tool." + name)} (${key})`, click: () => viewer.executeCommand("tool." + name) }));
		this.#refreshList.push(() => toolButtonList.forEach((button, index) => setPressed(button, viewport.getToolName() === TOOL_LIST[index][0])));

		const localButton = createButton({ icon: "world", text: "", title: "", className: "spaceButton", click: () => viewer.executeCommand("toggleLocal") });
		this.#refreshList.push(() => {
			const isLocal = viewport.getSnapSettings().isLocal;
			localButton.firstChild.replaceWith(createIcon(isLocal ? "local" : "world"));
			localButton.lastChild.textContent = readViewerText(isLocal ? "localAxis" : "worldAxis");
			localButton.title = readViewerText("toggleLocal") + " (X)";
		});

		const createSnap = (iconName, textName, enabledName, stepName, unit) => {
			const button = createButton({ icon: iconName, title: readViewerText(textName), click: () => viewer.changeSnap({ [enabledName]: !viewport.getSnapSettings()[enabledName] }) });
			const field = new NumberField({ label: `${readViewerText(textName)} ${readViewerText("snapStep")}`, step: stepName === "rotateStep" ? 1 : 0.01, digitCount: 3, unit: unit, input: (value) => viewer.changeSnap({ [stepName]: System.Math.max(value, 0.001) }), commit: () => {} });
			this.#refreshList.push(() => {
				const settings = viewport.getSnapSettings();
				setPressed(button, settings[enabledName]);
				field.setValue(settings[stepName]);
			});
			return createElement("div", "snapGroup", {}, [button, field.getElement()]);
		};

		const undoButton = createButton({ icon: "undo", title: "", click: () => viewer.executeCommand("undo") });
		const redoButton = createButton({ icon: "redo", title: "", click: () => viewer.executeCommand("redo") });
		this.#refreshList.push(() => {
			const document = viewer.getDocument();
			for (const [button, textName, canRun, label, key] of [[undoButton, "undo", document.canUndo(), document.getUndoLabel(), "Ctrl+Z"], [redoButton, "redo", document.canRedo(), document.getRedoLabel(), "Ctrl+Shift+Z"]]) {
				button.disabled = !canRun;
				button.title = `${readViewerText(textName)}${label !== "" ? ": " + readViewerText(label) : ""} (${readShortcutText(key)})`;
				button.setAttribute("aria-label", button.title);
			}
		});

		const addButton = createButton({ icon: "plus", text: readViewerText("add"), title: readViewerText("addHint"), className: "addButton", click: () => viewer.executeCommand("openAddMenu", addButton.getBoundingClientRect()) });
		addButton.setAttribute("data-popup-owner", "");
		const panelButtonList = [["hierarchy", "panelLeft"], ["assets", "panelBottom"], ["inspector", "panelRight"]].map(([name, iconName]) => {
			const button = createButton({ icon: iconName, title: readViewerText(name), click: () => viewer.executeCommand("panel." + name) });
			button.setAttribute("data-panel", name);
			this.#refreshList.push(() => setPressed(button, viewer.isPanelOpen(name)));
			return button;
		});
		const createGroup = (className, childList) => createElement("div", "toolGroup " + className, {}, childList);
		return createElement("div", "toolRow", {}, [
			createGroup("history", [undoButton, redoButton]), createGroup("tools", toolButtonList), createGroup("space", [localButton]),
			createGroup("snap", [createSnap("magnet", "snapMove", "isMoveSnapped", "moveStep"), createSnap("angle", "snapRotate", "isRotateSnapped", "rotateStep", "°"), createSnap("ratio", "snapScale", "isScaleSnapped", "scaleStep")]),
			createGroup("add", [addButton]), createElement("div", "toolSpace"), createGroup("panels", panelButtonList),
		]);
	}

	//==============================================================================
	// 씬 화면 위의 칸.
	//==============================================================================
	#createViewBar() {
		const viewer = this.#viewer;
		const viewport = viewer.getViewport();
		const cameraField = new SelectField({
			label: readViewerText("viewCamera"),
			readItems: () => [...(viewer.isEditing() ? [{ value: FREE_VIEW, text: readViewerText("freeView") }] : []), ...readList(viewer.getDocument().getData(), "cameras").map((camera) => ({ value: camera.name, text: camera.name }))],
			change: (name) => viewer.executeCommand("lookThrough", name !== FREE_VIEW ? name : null),
		});
		const shadingField = new SelectField({
			label: readViewerText("shading"), readItems: () => [ViewMode.shaded, ViewMode.unlit, ViewMode.wireframe].map((mode) => ({ value: mode, text: readViewerText("shading." + mode) })),
			change: (mode) => viewer.executeCommand("shading." + mode),
		});
		const gridButton = createButton({ icon: "grid", title: readViewerText("toggleGrid") + " (G)", click: () => viewer.executeCommand("toggleGrid") });
		const colliderButton = createButton({ icon: "collider", title: readViewerText("toggleColliders") + " (C)", click: () => viewer.executeCommand("toggleColliders") });
		const navigationButton = createButton({ icon: "navigation", title: readViewerText("toggleNavigation") + " (N)", click: () => viewer.executeCommand("toggleNavigation") });
		const walkButton = createButton({ icon: "person", title: readViewerText("walk") + " (T)", click: () => viewer.executeCommand("walk") });
		const fullButton = createButton({ icon: "fullscreen", title: readViewerText("fullscreen"), click: () => viewer.executeCommand("fullscreen") });
		const freeButton = createButton({ icon: "close", text: readViewerText("leaveCamera"), className: "small leaveButton", click: () => viewer.executeCommand("lookThrough", null) });
		this.#refreshList.push(() => {
			const cameraName = viewport.getCamera().getCameraName();
			cameraField.setValue(cameraName !== null ? cameraName : FREE_VIEW);
			shadingField.setValue(viewer.getDocument().getViewMode());
			setPressed(gridButton, viewport.isGridShown());
			gridButton.hidden = !viewer.isEditing();
			setPressed(colliderButton, viewer.getCollisionView().isColliderShown());
			setPressed(navigationButton, viewer.getCollisionView().isNavigationShown());
			colliderButton.hidden = !viewer.isEditing();
			navigationButton.hidden = !viewer.isEditing();
			freeButton.hidden = !viewer.isEditing() || cameraName === null;
		});
		return createElement("div", "viewBar", {}, [cameraField.getElement(), shadingField.getElement(), gridButton, colliderButton, navigationButton, walkButton, fullButton, freeButton]);
	}
}
