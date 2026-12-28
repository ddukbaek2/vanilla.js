//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Scene3D } from "../../src/graphics3d/scene3d.js";
import { SceneSection3D } from "../../src/graphics3d/scene3ddocument.js";
import { ShadowFilter } from "../../src/core/qualitysettings.js";
import { ToneMapping } from "../../src/graphics3d/postprocessstack.js";
import { Pane, PaneStyle, PaneTheme } from "../../src/web/pane.js";
import {
	EditorTheme, applyEditorTheme, setEditorCommandHandler, wrapEditorIconMarkup, createEditorSectionElement, createEditorListRowElement, setEditorListRowSelected,
	createEditorHeaderButtonElement, createEditorGroupElement, createEditorPropertyRowElement, appendEditorBooleanRow, appendEditorSelectRow, buildEditorWindowLayout, EDITOR_ICON_SHAPES,
} from "../common/editorkit.js";
import { OrbitControl } from "./orbitcontrol.js";
import { getViewerLanguage, readViewerText, setViewerLanguage } from "./viewertext.js";
import studioSceneText from "./scenes/studio.scene3d.json";
import toonSceneText from "./scenes/toon.scene3d.json";
import realisticSceneText from "./scenes/realistic.scene3d.json";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 도구에 든 기본 씬. (주소 꼬리의 scene 에 이름으로도 준다)
const BUILTIN_SCENE_TABLE = {
	studio: { textName: "studioScene", jsonText: studioSceneText },
	toon: { textName: "toonScene", jsonText: toonSceneText },
	realistic: { textName: "realisticScene", jsonText: realisticSceneText },
};
const SCENE_FILE_SUFFIX = ".scene3d.json";
const MODEL_FILE_PATTERN = /\.(glb|vrm|fbx)$/i;
const ENVIRONMENT_FILE_PATTERN = /\.hdr$/i;
const FIT_MARGIN = 1.15;
const MAXIMUM_FRAME_SECONDS = 0.1; // 다른 탭에 다녀온 뒤 클립이 한꺼번에 뛰지 않게.
const ENVIRONMENT_NONE = "environmentNone";
const ENVIRONMENT_SKY = "environmentSky";
const ENVIRONMENT_FILE = "environmentFile";


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 주소나 경로의 파일 이름.
//==============================================================================
function readFileName(path) {
	const cleanPath = path.split(/[?#]/)[0];
	return System.decodeURIComponent(cleanPath.slice(cleanPath.lastIndexOf("/") + 1));
}

//==============================================================================
// 선형 색을 "#rrggbb" 로. (고르는 칸은 화면 색을 보인다)
//==============================================================================
function composeHexText(color) {
	return "#" + color.map((value) => {
		const amount = System.Math.max(0, System.Math.min(1, value));
		const encoded = amount <= 0.0031308 ? amount * 12.92 : 1.055 * System.Math.pow(amount, 1 / 2.4) - 0.055;
		return System.Math.round(encoded * 255).toString(16).padStart(2, "0");
	}).join("");
}

//==============================================================================
// "#rrggbb" 를 선형 색으로. (셋째 자리까지 다듬어 파일을 읽기 쉽게)
//==============================================================================
function parseHexText(hexText) {
	return [1, 3, 5].map((offset) => {
		const value = System.Number.parseInt(hexText.slice(offset, offset + 2), 16) / 255;
		const linear = value <= 0.04045 ? value / 12.92 : System.Math.pow((value + 0.055) / 1.055, 2.4);
		return roundValue(linear, 4);
	});
}

//==============================================================================
// 소수 자리 다듬기.
//==============================================================================
function roundValue(value, digitCount) {
	return System.Number(value.toFixed(digitCount));
}

//==============================================================================
// 빛의 색을 세기와 빛깔로 나누기. (세기는 가장 큰 채널)
//==============================================================================
function splitLightColor(color) {
	const intensity = System.Math.max(color[0], color[1], color[2]);
	return { intensity: intensity, tint: intensity > 0 ? color.map((value) => value / intensity) : [1, 1, 1] };
}

//==============================================================================
// 파일 내려받게 하기.
//==============================================================================
function downloadBlob(blob, fileName) {
	const address = System.URL.createObjectURL(blob);
	const linkElement = System.document.createElement("a");
	linkElement.href = address;
	linkElement.download = fileName;
	linkElement.click();
	System.setTimeout(() => {
		System.URL.revokeObjectURL(address);
	}, 1000);
}

//==============================================================================
// 끌어다 놓은 것에서 파일 모으기. (폴더 안까지, 경로 → File)
//==============================================================================
async function readDroppedFiles(dataTransfer) {
	const fileTable = new System.Map();
	const entryList = System.Array.from(dataTransfer.items).map((item) => typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null).filter((entry) => entry !== null);
	if (entryList.length === 0) {
		for (const file of dataTransfer.files) {
			fileTable.set(file.name, file);
		}
		return fileTable;
	}
	const readEntry = async (entry, directory) => {
		const path = directory + entry.name;
		if (entry.isFile) {
			fileTable.set(path, await new System.Promise((resolve, reject) => entry.file(resolve, reject)));
			return;
		}
		const reader = entry.createReader();
		while (true) {
			const childList = await new System.Promise((resolve, reject) => reader.readEntries(resolve, reject));
			if (childList.length === 0) {
				return;
			}
			for (const child of childList) {
				await readEntry(child, path + "/");
			}
		}
	};
	for (const entry of entryList) {
		await readEntry(entry, "");
	}
	return fileTable;
}


//==============================================================================
// 씬 뷰어. (씬 파일 하나와 모델 파일 하나를 띄워 보고, 고쳐서 씬 파일로 내려받는다)
// - 창과 조작 UI 는 DOM(Pane)이고, 화면은 Scene3D 가 캔버스에 바로 그린다. (엔진과 품질 단계 없이, 어디서나 같은 화면)
// - 주소 꼬리: ?scene=<씬 주소나 studio, toon, realistic>&model=<모델 주소>&clip=<클립 이름>&time=<초>&lang=<ko, en>&capture=1
//   capture=1 이면 UI 없이 창 전체에 그리고, 다 읽은 뒤 화면을 고정해 window.__sceneReady 를 참으로 둔다. 읽지 못하면 window.__sceneError 에 글을 둔다.
//==============================================================================
class SceneViewer {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { URLSearchParams } */ #parameters;
	/** @private @type { boolean } */ #isCapture;
	/** @private @type { HTMLCanvasElement } */ #canvas;
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { Scene3D | null } */ #scene;
	/** @private @type { object | null } */ #sceneSource; // 지금 씬의 원본. ({ key, jsonText, readFile }, 처음 값으로 되돌릴 때)
	/** @private @type { object | null } */ #modelFile; // 빈 자리에 끼운 모델. ({ name, bytes, address }, 씬을 바꿔도 이어 끼운다, address 는 주소에서 받은 모델의 주소이고 끌어다 놓은 것이면 null)
	/** @private @type { Map<string, File> } */ #droppedFileTable; // 끌어다 놓은 파일. (경로 → 파일)
	/** @private @type { Pane | null } */ #rootPane;
	/** @private @type { HTMLElement | null } */ #sceneListElement;
	/** @private @type { HTMLElement | null } */ #objectListElement;
	/** @private @type { HTMLElement | null } */ #settingsElement;
	/** @private @type { HTMLElement | null } */ #statusTextElement;
	/** @private @type { HTMLElement } */ #hintElement;
	/** @private @type { HTMLInputElement } */ #fileInputElement;
	/** @private @type { Set<string> } */ #foldedGroupSet; // 접은 묶음. (다시 지어도 접힌 채)
	/** @private @type { object | null } */ #timeRow; // 시각 막대. (돌리는 동안 따라 움직인다)
	/** @private @type { number } */ #previousTime;
	/** @private @type { number } */ #loadSerial; // 읽기를 시작할 때마다 오르는 번호. (늦게 끝난 앞의 읽기를 버린다)

	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		this.#parameters = new System.URLSearchParams(System.location.search);
		this.#isCapture = this.#parameters.get("capture") === "1";
		this.#scene = null;
		this.#sceneSource = null;
		this.#modelFile = null;
		this.#droppedFileTable = new System.Map();
		this.#rootPane = null;
		this.#sceneListElement = null;
		this.#objectListElement = null;
		this.#settingsElement = null;
		this.#statusTextElement = null;
		this.#foldedGroupSet = new System.Set(["ambientLight", "outline"]);
		this.#timeRow = null;
		this.#previousTime = 0;
		this.#loadSerial = 0;
		this.#canvas = System.document.createElement("canvas");
		this.#canvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;display:block;outline:none;";
		this.#webGL2RenderingContext = this.#canvas.getContext("webgl2", { antialias: true, stencil: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
		this.#hintElement = System.document.createElement("div");
		this.#hintElement.style.cssText = "position:absolute;left:0;right:0;bottom:14px;text-align:center;pointer-events:none;font-size:12px;color:#ffffff;text-shadow:0 1px 3px rgba(0,0,0,0.8);";
		this.#fileInputElement = System.document.createElement("input");
		this.#fileInputElement.type = "file";
		this.#fileInputElement.multiple = true;
		this.#fileInputElement.style.display = "none";
		this.#fileInputElement.addEventListener("change", async () => {
			const fileTable = new System.Map(System.Array.from(this.#fileInputElement.files, (file) => [file.name, file]));
			this.#fileInputElement.value = "";
			await this.openFiles(fileTable);
		});
	}

	//==============================================================================
	// 실행.
	//==============================================================================
	async run() {
		const language = this.#parameters.get("lang");
		setViewerLanguage(language !== null ? language : (System.navigator.language.startsWith("ko") ? "ko" : "en"));
		if (this.#isCapture) {
			System.__sceneReady = false;
			System.document.body.appendChild(this.#canvas);
		}
		else {
			System.document.body.appendChild(this.#fileInputElement);
			this.buildLayout();
			this.#listenInput();
		}
		if (this.#webGL2RenderingContext === null) {
			this.#reportError(new System.Error("WebGL2"));
			return;
		}
		await this.#loadFromParameters();
		if (this.#isCapture) {
			this.#finishCapture();
			return;
		}
		this.#previousTime = System.performance.now();
		System.requestAnimationFrame((currentTime) => this.#drawFrame(currentTime));
	}

	//==============================================================================
	// 주소 꼬리의 씬과 모델 읽기.
	//==============================================================================
	async #loadFromParameters() {
		const sceneAddress = this.#parameters.get("scene") !== null ? this.#parameters.get("scene") : "studio";
		const modelAddress = this.#parameters.get("model");
		if (modelAddress !== null) {
			try {
				const address = new System.URL(modelAddress, System.document.baseURI).href;
				this.#modelFile = { name: readFileName(modelAddress), bytes: await this.#fetchBytes(address), address: address };
			}
			catch (error) {
				this.#reportError(error);
			}
		}
		if (BUILTIN_SCENE_TABLE[sceneAddress] !== undefined) {
			await this.openBuiltinScene(sceneAddress);
		}
		else {
			await this.openSceneAddress(new System.URL(sceneAddress, System.document.baseURI).href);
		}
		const slot = this.#scene !== null ? this.#readSlot() : null;
		if (slot === null) {
			return;
		}
		const clipName = this.#parameters.get("clip");
		const clipTime = this.#parameters.get("time");
		if (clipName !== null || clipTime !== null) {
			const animation = { isPlaying: !this.#isCapture };
			if (clipName !== null) {
				animation.clip = clipName;
			}
			if (clipTime !== null) {
				animation.time = System.Number(clipTime);
			}
			slot.setSettings({ animation: animation });
			this.refreshSettings();
		}
	}

	//==============================================================================
	// 고정한 화면 내기. (헤드리스로 같은 화면을 찍을 때, 셰이더를 다 지은 뒤 그리고 알린다)
	//==============================================================================
	#finishCapture() {
		if (this.#scene === null) {
			return; // 읽지 못함. (__sceneError 에 글이 있다)
		}
		const scene = this.#scene;
		scene.getRenderer().setAsyncProgramBuild(false);
		const drawFixedFrame = () => {
			this.#resizeCanvas();
			scene.draw();
		};
		drawFixedFrame();
		drawFixedFrame();
		System.addEventListener("resize", drawFixedFrame);
		System.requestAnimationFrame(() => {
			System.requestAnimationFrame(() => {
				System.__sceneReady = System.__sceneError === undefined;
			});
		});
	}

	//==============================================================================
	// 창 구성. (언어를 바꾸면 다시 짓는다)
	//==============================================================================
	buildLayout() {
		if (this.#rootPane !== null) {
			this.#rootPane.getContainer().remove();
		}
		const mainPane = new Pane({ direction: "horizontal", size: "flex" });
		const leftPane = new Pane({ direction: "vertical", size: 230, minSize: 150 });
		const scenesPane = new Pane({ size: 190, minSize: 90 });
		const scenesElement = createEditorSectionElement(readViewerText("scenes"), null);
		this.#sceneListElement = PaneStyle.create("div", "", { style: { flex: "1", overflowY: "auto", position: "relative" } });
		scenesElement.appendChild(this.#sceneListElement);
		scenesPane.getContainer().appendChild(scenesElement);
		const objectsPane = new Pane({ size: "flex", minSize: 90 });
		const objectsElement = createEditorSectionElement(readViewerText("objects"), null);
		this.#objectListElement = PaneStyle.create("div", "", { style: { flex: "1", overflowY: "auto", position: "relative" } });
		objectsElement.appendChild(this.#objectListElement);
		objectsPane.getContainer().appendChild(objectsElement);
		leftPane.addPane(scenesPane);
		leftPane.addPane(objectsPane);

		const viewPane = new Pane({ size: "flex", minSize: 200 });
		const viewElement = createEditorSectionElement(readViewerText("screen"), null);
		const viewTitleElement = viewElement.firstChild;
		viewTitleElement.style.display = "flex";
		viewTitleElement.style.alignItems = "center";
		viewTitleElement.style.paddingRight = "6px";
		viewTitleElement.appendChild(PaneStyle.create("div", "", { style: { position: "relative", width: "auto", height: "auto", flex: "1" } }));
		for (const commandId of ["fitModel", "downloadScene", "downloadImage"]) {
			const buttonElement = createEditorHeaderButtonElement(readViewerText(commandId));
			buttonElement.addEventListener("click", () => {
				this.executeCommand(commandId);
			});
			viewTitleElement.appendChild(buttonElement);
		}
		const canvasHolderElement = PaneStyle.create("div", "", { style: { position: "relative", width: "auto", height: "auto", flex: "1", backgroundColor: "#000000", overflow: "hidden" } });
		canvasHolderElement.appendChild(this.#canvas);
		canvasHolderElement.appendChild(this.#hintElement);
		viewElement.appendChild(canvasHolderElement);
		viewPane.getContainer().appendChild(viewElement);

		const settingsPane = new Pane({ size: 330, minSize: 220 });
		const settingsSectionElement = createEditorSectionElement(readViewerText("settings"), null);
		this.#settingsElement = PaneStyle.create("div", "", { style: { flex: "1", overflowY: "auto", position: "relative", paddingBottom: "40px" } });
		settingsSectionElement.appendChild(this.#settingsElement);
		settingsPane.getContainer().appendChild(settingsSectionElement);

		mainPane.addPane(leftPane);
		mainPane.addPane(viewPane);
		mainPane.addPane(settingsPane);
		const windowLayout = buildEditorWindowLayout(this.#createMenuDefinitions(), mainPane);
		this.#rootPane = windowLayout.rootPane;
		this.#statusTextElement = windowLayout.statusTextElement;
		this.#rootPane.attachTo(System.document.body);
		this.#hintElement.textContent = readViewerText("controlHint");
		this.refreshLists();
		this.refreshSettings();
	}

	//==============================================================================
	// 메뉴 막대의 내용.
	//==============================================================================
	#createMenuDefinitions() {
		return [
			{
				title: readViewerText("file"),
				items: [
					{ id: "openFiles", label: readViewerText("openFiles"), shortcut: "Ctrl+O" },
					{ id: "downloadScene", label: readViewerText("downloadScene"), shortcut: "Ctrl+S" },
					{ id: "downloadImage", label: readViewerText("downloadImage") },
					{ separator: true },
					{ id: "resetScene", label: readViewerText("resetScene") },
				],
			},
			{
				title: readViewerText("view"),
				items: [{ id: "fitModel", label: readViewerText("fitModel"), shortcut: "F" }],
			},
			{
				title: readViewerText("language"),
				items: [{ id: "language.ko", label: "한국어" }, { id: "language.en", label: "English" }],
			},
		];
	}

	//==============================================================================
	// 명령 하나 하기.
	//==============================================================================
	/**
	 * @param { string } commandId - 명령 이름.
	 */
	executeCommand(commandId) {
		switch (commandId) {
			case "openFiles": {
				this.#fileInputElement.click();
				return;
			}
			case "downloadScene": {
				this.downloadScene();
				return;
			}
			case "downloadImage": {
				this.downloadImage();
				return;
			}
			case "fitModel": {
				this.fitModel();
				return;
			}
			case "resetScene": {
				if (this.#sceneSource !== null) {
					this.#openScene(this.#sceneSource);
				}
				return;
			}
			case "language.ko":
			case "language.en": {
				setViewerLanguage(commandId.slice("language.".length));
				this.buildLayout();
				return;
			}
			default: {
				System.console.warn("모르는 명령: " + commandId);
			}
		}
	}

	//==============================================================================
	// 켜진 명령인지. (메뉴의 표시)
	//==============================================================================
	/**
	 * @param { string } commandId - 명령 이름.
	 * @returns { boolean } 켜졌으면 true.
	 */
	isCommandChecked(commandId) {
		return commandId === "language." + getViewerLanguage();
	}

	//==============================================================================
	// 누름과 끌어다 놓기 듣기.
	//==============================================================================
	#listenInput() {
		new OrbitControl(this.#canvas, () => this.#scene, () => {});
		this.#canvas.addEventListener("dblclick", () => {
			this.fitModel();
		});
		System.addEventListener("dragover", (dragEvent) => {
			dragEvent.preventDefault();
		});
		System.addEventListener("drop", async (dragEvent) => {
			dragEvent.preventDefault();
			await this.openFiles(await readDroppedFiles(dragEvent.dataTransfer));
		});
		System.addEventListener("keydown", (keyboardEvent) => {
			const isCommandKey = keyboardEvent.ctrlKey || keyboardEvent.metaKey;
			const key = keyboardEvent.key.toLowerCase();
			if (isCommandKey && (key === "o" || key === "s")) {
				keyboardEvent.preventDefault();
				this.executeCommand(key === "o" ? "openFiles" : "downloadScene");
				return;
			}
			const isTyping = ["INPUT", "SELECT", "TEXTAREA"].includes(keyboardEvent.target.tagName);
			if (!isTyping && !isCommandKey && key === "f") {
				this.executeCommand("fitModel");
			}
		});
	}

	//==============================================================================
	// 캔버스를 놓인 자리의 화소 크기로.
	//==============================================================================
	#resizeCanvas() {
		const canvas = this.#canvas;
		const width = System.Math.max(1, System.Math.round(canvas.clientWidth * System.devicePixelRatio));
		const height = System.Math.max(1, System.Math.round(canvas.clientHeight * System.devicePixelRatio));
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}
	}

	//==============================================================================
	// 프레임.
	//==============================================================================
	#drawFrame(currentTime) {
		System.requestAnimationFrame((nextTime) => this.#drawFrame(nextTime));
		const deltaTime = System.Math.min(MAXIMUM_FRAME_SECONDS, System.Math.max(0, currentTime - this.#previousTime) / 1000);
		this.#previousTime = currentTime;
		const scene = this.#scene;
		if (scene === null) {
			return;
		}
		this.#resizeCanvas();
		scene.update(deltaTime);
		scene.draw();
		if (this.#timeRow !== null) {
			this.#timeRow.follow();
		}
	}

	//==============================================================================
	// 주소의 파일 받기.
	//==============================================================================
	async #fetchBytes(address) {
		const response = await System.fetch(address);
		if (!response.ok) {
			throw new System.Error(`${address} (${response.status})`);
		}
		return new System.Uint8Array(await response.arrayBuffer());
	}

	//==============================================================================
	// 끌어다 놓은 파일 찾기. (씬 파일의 폴더에서 본 경로, 없으면 파일 이름만 같은 것)
	//==============================================================================
	async #readDroppedFile(directory, path) {
		const joinedPath = new System.URL(path, "file:///" + directory).pathname.slice(1);
		let file = this.#droppedFileTable.get(System.decodeURIComponent(joinedPath));
		if (file === undefined) {
			const fileName = readFileName(path);
			file = System.Array.from(this.#droppedFileTable.entries()).filter(([droppedPath]) => readFileName(droppedPath) === fileName).map((entry) => entry[1])[0];
		}
		return file !== undefined ? new System.Uint8Array(await file.arrayBuffer()) : null;
	}

	//==============================================================================
	// 도구에 든 씬 열기.
	//==============================================================================
	/**
	 * @param { string } name - "studio", "toon", "realistic".
	 */
	async openBuiltinScene(name) {
		await this.#openScene({
			key: name, name: name, jsonText: BUILTIN_SCENE_TABLE[name].jsonText,
			readFile: async (path) => {
				const bytes = await this.#readDroppedFile("", path);
				if (bytes !== null) {
					return bytes;
				}
				if (this.#modelFile === null || this.#modelFile.address === null) {
					throw new System.Error(path);
				}
				return this.#fetchBytes(new System.URL(path.split("/").map(System.encodeURIComponent).join("/"), this.#modelFile.address).href);
			},
		});
	}

	//==============================================================================
	// 주소의 씬 열기.
	//==============================================================================
	/**
	 * @param { string } address - 씬 파일의 주소.
	 */
	async openSceneAddress(address) {
		try {
			const jsonText = new System.TextDecoder().decode(await this.#fetchBytes(address));
			await this.#openScene({
				key: address, name: readFileName(address).replace(SCENE_FILE_SUFFIX, ""), jsonText: jsonText,
				readFile: async (path) => {
					try {
						return await this.#fetchBytes(new System.URL(path.split("/").map(System.encodeURIComponent).join("/"), address).href);
					}
					catch (error) {
						// 이 씬에 끌어다 놓은 모델의 텍스처는 주소에 없고 함께 놓은 파일에 있다.
						const bytes = await this.#readDroppedFile("", path);
						if (bytes === null) {
							throw error;
						}
						return bytes;
					}
				},
			});
		}
		catch (error) {
			this.#reportError(error);
		}
	}

	//==============================================================================
	// 파일 열기. (씬, 모델, 환경 그림을 가려 연다, 텍스처는 씬이 찾을 때 준다)
	//==============================================================================
	/**
	 * @param { Map<string, File> } fileTable - 경로 → 파일.
	 */
	async openFiles(fileTable) {
		for (const [path, file] of fileTable) {
			this.#droppedFileTable.set(path, file);
		}
		const pathList = System.Array.from(fileTable.keys());
		const scenePath = pathList.find((path) => path.toLowerCase().endsWith(".json"));
		const modelPath = pathList.find((path) => MODEL_FILE_PATTERN.test(path));
		const environmentPath = pathList.find((path) => ENVIRONMENT_FILE_PATTERN.test(path));
		if (scenePath !== undefined) {
			const directory = scenePath.slice(0, scenePath.lastIndexOf("/") + 1);
			const jsonText = await fileTable.get(scenePath).text();
			await this.#openScene({
				key: scenePath, name: readFileName(scenePath).replace(SCENE_FILE_SUFFIX, ""), jsonText: jsonText,
				readFile: async (path) => {
					const bytes = await this.#readDroppedFile(directory, path);
					if (bytes === null) {
						throw new System.Error(`${readViewerText("missingFiles")}: ${path}`);
					}
					return bytes;
				},
			});
			const isModelUsed = this.#scene !== null && modelPath !== undefined && this.#scene.toJsonText().includes(System.JSON.stringify(readFileName(modelPath)).slice(1, -1));
			if (modelPath === undefined || isModelUsed) {
				return;
			}
		}
		if (modelPath !== undefined) {
			await this.openModel(readFileName(modelPath), new System.Uint8Array(await fileTable.get(modelPath).arrayBuffer()));
		}
		if (environmentPath !== undefined && scenePath === undefined && this.#scene !== null) {
			const fileName = readFileName(environmentPath);
			this.#scene.setFileBytes(fileName, new System.Uint8Array(await fileTable.get(environmentPath).arrayBuffer()));
			await this.#runChange(() => this.#scene.setSettings(SceneSection3D.environment, { file: fileName, isSkyVisible: true }));
			this.refreshSettings();
		}
	}

	//==============================================================================
	// 씬 열기. (다 읽은 뒤 바꾸고, 끼워 둔 모델을 이어 끼운다)
	//==============================================================================
	async #openScene(source) {
		this.#loadSerial += 1;
		const serial = this.#loadSerial;
		this.#showStatus(readViewerText("loading"));
		try {
			const scene = await Scene3D.createFromFiles(this.#webGL2RenderingContext, source.jsonText, source.readFile);
			if (serial !== this.#loadSerial) {
				scene.destroy();
				return;
			}
			if (this.#scene !== null) {
				this.#scene.destroy();
			}
			this.#scene = scene;
			this.#sceneSource = source;
			if (this.#modelFile !== null && (this.#readSlot() === null || this.#readSlot().getModel() === null)) {
				await this.#attachModel();
			}
			this.#showReady();
		}
		catch (error) {
			this.#reportError(error);
		}
		this.refreshLists();
		this.refreshSettings();
	}

	//==============================================================================
	// 모델 끼우기.
	//==============================================================================
	/**
	 * @param { string } name - 파일 이름. (씬 파일에 이 이름으로 적는다)
	 * @param { Uint8Array } bytes - 파일의 바이트.
	 */
	async openModel(name, bytes) {
		this.#modelFile = { name: name, bytes: bytes, address: null };
		if (this.#scene !== null) {
			this.#showStatus(readViewerText("loading"));
			try {
				await this.#attachModel();
				this.#showReady();
			}
			catch (error) {
				this.#reportError(error);
			}
		}
		this.refreshLists();
		this.refreshSettings();
	}

	//==============================================================================
	// 빈 자리에 모델 넣기. (빈 자리가 없는 씬이면 물체를 더한다)
	//==============================================================================
	async #attachModel() {
		const scene = this.#scene;
		let slot = this.#readSlot();
		if (slot === null) {
			this.#showStatus(readViewerText("noSlot"));
			slot = await scene.addObject({ name: "model", isSlot: true });
		}
		await slot.setModel(this.#modelFile.name, this.#modelFile.bytes);
		if (slot.getAnimationNameList().length > 0 && !this.#isCapture) {
			slot.setSettings({ animation: { clip: slot.getAnimationNameList()[0] } });
		}
	}

	//==============================================================================
	// 모델을 끼우는 자리. (isSlot 이 없으면 이름이 model 인 물체)
	//==============================================================================
	#readSlot() {
		const slot = this.#scene.findSlot();
		return slot !== null ? slot : this.#scene.findObject("model");
	}

	//==============================================================================
	// 카메라와 그림자를 모델 크기에 맞추기. (씬 파일에도 저절로 맞추기로 적는다)
	//==============================================================================
	fitModel() {
		const scene = this.#scene;
		if (scene === null) {
			return;
		}
		const slot = this.#readSlot();
		const cameraName = scene.getActiveCameraName();
		const fit = { margin: FIT_MARGIN };
		if (slot !== null && slot.getModel() !== null) {
			fit.object = slot.getName();
		}
		scene.setCameraSettings(cameraName !== null ? cameraName : "main", { fit: fit, nearDistance: null, farDistance: null });
		if (scene.getSettings(SceneSection3D.shadow) !== null) {
			scene.setSettings(SceneSection3D.shadow, { extent: null, focusPosition: null, nearDistance: null, farDistance: null });
		}
		this.refreshSettings();
	}

	//==============================================================================
	// 씬 파일로 내려받기.
	//==============================================================================
	downloadScene() {
		if (this.#scene !== null) {
			downloadBlob(new System.Blob([this.#scene.toJsonText()], { type: "application/json" }), this.#sceneSource.name + SCENE_FILE_SUFFIX);
		}
	}

	//==============================================================================
	// 지금 화면을 그림으로 내려받기.
	//==============================================================================
	downloadImage() {
		if (this.#scene === null) {
			return;
		}
		this.#scene.draw();
		this.#canvas.toBlob((blob) => {
			downloadBlob(blob, this.#sceneSource.name + ".png");
		});
	}

	//==============================================================================
	// 상태줄에 글 내기.
	//==============================================================================
	#showStatus(text) {
		if (this.#statusTextElement !== null) {
			this.#statusTextElement.textContent = text;
			this.#statusTextElement.style.color = "";
		}
	}

	//==============================================================================
	// 다 읽었음 알리기. (모델이 가리키는 텍스처가 없는 것처럼 다 읽지 못한 것이 있으면 그 글까지)
	//==============================================================================
	#showReady() {
		const warningList = this.#scene.getObjectNameList().flatMap((name) => this.#scene.findObject(name).getModelWarningList());
		if (warningList.length === 0) {
			this.#showStatus(readViewerText("ready"));
			return;
		}
		this.#showStatus(`${readViewerText("readyWithWarnings")}: ${warningList.join(" ")}`);
		if (this.#statusTextElement !== null) {
			this.#statusTextElement.style.color = EditorTheme.errorColor;
		}
	}

	//==============================================================================
	// 읽지 못함 알리기. (상태줄과 콘솔, 고정 화면이면 window.__sceneError)
	//==============================================================================
	#reportError(error) {
		const text = `${readViewerText("loadFailed")}: ${error.message}`;
		System.console.error(text);
		this.#showStatus(text);
		if (this.#statusTextElement !== null) {
			this.#statusTextElement.style.color = EditorTheme.errorColor;
		}
		if (this.#isCapture) {
			System.__sceneError = error.message;
		}
	}

	//==============================================================================
	// 고치기 하나 하기. (읽지 못하면 상태줄에 알린다)
	//==============================================================================
	async #runChange(change) {
		try {
			await change();
		}
		catch (error) {
			this.#reportError(error);
		}
	}

	//==============================================================================
	// 왼쪽 목록 다시 짓기.
	//==============================================================================
	refreshLists() {
		if (this.#sceneListElement === null) {
			return;
		}
		this.#sceneListElement.replaceChildren();
		for (const name of System.Object.keys(BUILTIN_SCENE_TABLE)) {
			const rowElement = createEditorListRowElement(wrapEditorIconMarkup(EDITOR_ICON_SHAPES.file), readViewerText(BUILTIN_SCENE_TABLE[name].textName));
			setEditorListRowSelected(rowElement, this.#sceneSource !== null && this.#sceneSource.key === name);
			rowElement.addEventListener("click", () => {
				this.openBuiltinScene(name);
			});
			this.#sceneListElement.appendChild(rowElement);
		}
		if (this.#sceneSource !== null && BUILTIN_SCENE_TABLE[this.#sceneSource.key] === undefined) {
			const rowElement = createEditorListRowElement(wrapEditorIconMarkup(EDITOR_ICON_SHAPES.file), this.#sceneSource.name);
			setEditorListRowSelected(rowElement, true);
			this.#sceneListElement.appendChild(rowElement);
		}
		const hintElement = PaneStyle.create("div", "", { text: readViewerText("dropHint"), style: { position: "relative", width: "auto", height: "auto", padding: "10px 12px", fontSize: "12px", lineHeight: "1.5", color: PaneTheme.color.textDim } });
		this.#sceneListElement.appendChild(hintElement);
		this.#objectListElement.replaceChildren();
		for (const name of this.#scene !== null ? this.#scene.getObjectNameList() : []) {
			const settings = this.#scene.findObject(name).getSettings();
			const detail = settings.model !== undefined ? settings.model : (settings.mesh !== undefined ? settings.mesh.type : (settings.isSlot === true ? readViewerText("slotEmpty") : ""));
			this.#objectListElement.appendChild(createEditorListRowElement(wrapEditorIconMarkup(EDITOR_ICON_SHAPES.node), detail !== "" && detail !== undefined ? `${name} (${detail})` : name));
		}
	}

	//==============================================================================
	// 오른쪽 설정 칸 다시 짓기.
	//==============================================================================
	refreshSettings() {
		if (this.#settingsElement === null) {
			return;
		}
		const scrollTop = this.#settingsElement.scrollTop;
		this.#settingsElement.replaceChildren();
		this.#timeRow = null;
		if (this.#scene === null) {
			return;
		}
		this.#appendGroup("model", (parentElement) => this.#appendModelRows(parentElement));
		this.#appendGroup("camera", (parentElement) => this.#appendCameraRows(parentElement));
		this.#appendGroup("sun", (parentElement) => this.#appendSunRows(parentElement));
		this.#appendGroup("ambientLight", (parentElement) => this.#appendAmbientRows(parentElement));
		this.#appendGroup("environment", (parentElement) => this.#appendEnvironmentRows(parentElement));
		this.#appendGroup("postProcess", (parentElement) => this.#appendPostProcessRows(parentElement));
		this.#appendGroup("outline", (parentElement) => this.#appendOutlineRows(parentElement));
		this.#settingsElement.scrollTop = scrollTop;
	}

	//==============================================================================
	// 접는 묶음 하나.
	//==============================================================================
	#appendGroup(textName, appendRows) {
		const bodyElement = PaneStyle.create("div", "", { style: { position: "relative", width: "auto", height: "auto" } });
		const groupElement = createEditorGroupElement(readViewerText(textName), bodyElement, null);
		this.#settingsElement.appendChild(groupElement);
		this.#settingsElement.appendChild(bodyElement);
		appendRows(bodyElement);
		if (this.#foldedGroupSet.has(textName)) {
			groupElement.click();
		}
		groupElement.addEventListener("click", () => {
			if (bodyElement.style.display === "none") {
				this.#foldedGroupSet.add(textName);
			}
			else {
				this.#foldedGroupSet.delete(textName);
			}
		});
	}

	//==============================================================================
	// 막대 한 줄. (끌기와 직접 쓰기)
	//==============================================================================
	#appendSliderRow(parentElement, textName, value, minimum, maximum, step, change) {
		const rowElement = createEditorPropertyRowElement(parentElement, readViewerText(textName));
		const digitCount = System.Math.max(0, System.Math.ceil(-System.Math.log10(step)));
		const sliderElement = System.document.createElement("input");
		sliderElement.type = "range";
		sliderElement.min = String(minimum);
		sliderElement.max = String(maximum);
		sliderElement.step = String(step);
		sliderElement.style.cssText = "flex:1;min-width:0;accent-color:" + EditorTheme.accentColor + ";";
		const inputElement = PaneStyle.create("input", "input", { type: "text" });
		inputElement.style.cssText += "position:relative;width:56px;flex-shrink:0;text-align:right;";
		const show = (nextValue) => {
			sliderElement.value = String(nextValue);
			inputElement.value = nextValue.toFixed(digitCount);
		};
		show(value);
		sliderElement.addEventListener("input", () => {
			const nextValue = roundValue(System.Number(sliderElement.value), digitCount);
			inputElement.value = nextValue.toFixed(digitCount);
			change(nextValue);
		});
		inputElement.addEventListener("change", () => {
			const nextValue = System.Number(inputElement.value);
			if (System.Number.isFinite(nextValue)) {
				sliderElement.value = String(nextValue);
				change(nextValue);
			}
		});
		inputElement.addEventListener("keydown", (keyboardEvent) => {
			keyboardEvent.stopPropagation();
		});
		rowElement.appendChild(sliderElement);
		rowElement.appendChild(inputElement);
		return { show: show, sliderElement: sliderElement };
	}

	//==============================================================================
	// 색 한 줄. (선형 색을 화면 색으로 보이고 고른다)
	//==============================================================================
	#appendColorRow(parentElement, textName, color, change) {
		const rowElement = createEditorPropertyRowElement(parentElement, readViewerText(textName));
		const inputElement = System.document.createElement("input");
		inputElement.type = "color";
		inputElement.style.cssText = "width:44px;height:22px;padding:0;border:1px solid " + PaneTheme.color.border + ";background:transparent;cursor:pointer;";
		inputElement.value = composeHexText(color);
		inputElement.addEventListener("input", () => {
			change(parseHexText(inputElement.value));
		});
		rowElement.appendChild(inputElement);
	}

	//==============================================================================
	// 글 한 줄. (읽기만)
	//==============================================================================
	#appendInfoRow(parentElement, textName, text) {
		const rowElement = createEditorPropertyRowElement(parentElement, readViewerText(textName));
		rowElement.appendChild(PaneStyle.create("span", "", { text: text, style: { position: "relative", width: "auto", height: "auto", flex: "1", fontSize: "13px", color: EditorTheme.inkColor, overflowWrap: "anywhere" } }));
	}

	//==============================================================================
	// 켜고 끄는 한 줄. (바꾸면 딸린 줄이 달라져 설정 칸을 다시 짓는다)
	//==============================================================================
	#appendToggleRow(parentElement, textName, value, change) {
		appendEditorBooleanRow(parentElement, readViewerText(textName), value, async (isChecked) => {
			await this.#runChange(() => change(isChecked));
			this.refreshSettings();
		}, null);
	}

	//==============================================================================
	// 구역의 값 읽기. (적지 않았으면 빈 객체)
	//==============================================================================
	#readSection(section) {
		const settings = this.#scene.getSettings(section);
		return settings !== null ? settings : {};
	}

	//==============================================================================
	// 모델과 애니메이션의 줄.
	//==============================================================================
	#appendModelRows(parentElement) {
		const slot = this.#readSlot();
		const model = slot !== null ? slot.getModel() : null;
		if (model === null) {
			this.#appendInfoRow(parentElement, "modelFile", readViewerText("slotEmpty"));
			return;
		}
		const settings = slot.getSettings();
		const bounds = slot.getModelBounds();
		const drawableList = model.getDrawableList();
		const triangleCount = drawableList.reduce((sum, drawable) => sum + (drawable.isIndexed ? drawable.indexCount : drawable.vertexCount) / 3, 0);
		this.#appendInfoRow(parentElement, "modelFile", settings.model);
		if (bounds !== null) {
			this.#appendInfoRow(parentElement, "modelSize", bounds.maximum.map((value, axis) => (value - bounds.minimum[axis]).toPrecision(3)).join(" x "));
		}
		this.#appendInfoRow(parentElement, "modelParts", `${drawableList.length}, ${System.Math.round(triangleCount).toLocaleString("en")}`);
		if (settings.fit !== undefined) {
			this.#appendSliderRow(parentElement, "fitSize", settings.fit.size !== undefined ? settings.fit.size : 1, 0.1, 5, 0.05, (value) => slot.setSettings({ fit: { size: value } }));
		}
		const nameList = slot.getAnimationNameList();
		if (nameList.length === 0) {
			return;
		}
		const animation = settings.animation;
		const restPoseText = readViewerText("restPose");
		const clipName = animation !== undefined ? (animation.clip !== undefined ? animation.clip : nameList[0]) : restPoseText;
		appendEditorSelectRow(parentElement, readViewerText("animation"), [restPoseText, ...nameList], clipName, (nextName) => {
			slot.setSettings({ animation: nextName === restPoseText ? null : { clip: nextName, time: null } });
			this.refreshSettings();
		});
		if (animation === undefined) {
			return;
		}
		const clip = model.getAnimationList().find((entry) => entry.name === clipName);
		const duration = clip !== undefined ? clip.duration : 1;
		this.#appendToggleRow(parentElement, "isPlaying", animation.isPlaying !== false, (isChecked) => slot.setSettings({ animation: { isPlaying: isChecked } }));
		const timeRow = this.#appendSliderRow(parentElement, "clipTime", slot.getAnimationTime() % duration, 0, duration, 0.01, (value) => slot.setSettings({ animation: { time: value } }));
		this.#timeRow = {
			follow: () => {
				if (System.document.activeElement !== timeRow.sliderElement || slot.getSettings().animation.isPlaying !== false) {
					timeRow.show(slot.getAnimationTime() % duration);
				}
			},
		};
		this.#appendSliderRow(parentElement, "timeScale", animation.timeScale !== undefined ? animation.timeScale : 1, 0, 3, 0.05, (value) => slot.setSettings({ animation: { timeScale: value } }));
	}

	//==============================================================================
	// 카메라의 줄.
	//==============================================================================
	#appendCameraRows(parentElement) {
		const scene = this.#scene;
		const nameList = scene.getCameraNameList();
		if (nameList.length > 1) {
			appendEditorSelectRow(parentElement, readViewerText("cameraName"), nameList, scene.getActiveCameraName(), (name) => {
				scene.setActiveCamera(name);
				this.refreshSettings();
			});
		}
		const cameraName = scene.getActiveCameraName() !== null ? scene.getActiveCameraName() : "main";
		const settings = scene.getCameraSettings(cameraName) !== null ? scene.getCameraSettings(cameraName) : {};
		const degreesPerRadian = 180 / System.Math.PI;
		if (settings.isOrthographic !== true) {
			this.#appendSliderRow(parentElement, "fieldOfView", (settings.fieldOfView !== undefined ? settings.fieldOfView : 0.8) * degreesPerRadian, 5, 110, 1, (value) => scene.setCameraSettings(cameraName, { fieldOfView: roundValue(value / degreesPerRadian, 5) }));
		}
		this.#appendToggleRow(parentElement, "isOrthographic", settings.isOrthographic === true, (isChecked) => {
			const camera = scene.getCamera();
			const distance = System.Math.hypot(...camera.getEyePosition().toArray().map((value, axis) => value - camera.getTargetPosition().toArray()[axis]));
			scene.setCameraSettings(cameraName, isChecked ? { isOrthographic: true, orthographicHeight: 2 * distance * System.Math.tan(camera.getFieldOfView() * 0.5) } : { isOrthographic: null, orthographicHeight: null });
		});
		this.#appendToggleRow(parentElement, "isCameraFitted", settings.fit !== undefined, (isChecked) => {
			if (isChecked) {
				this.fitModel();
				return;
			}
			const camera = scene.getCamera();
			scene.setCameraSettings(cameraName, { fit: null, eyePosition: camera.getEyePosition().toArray(), targetPosition: camera.getTargetPosition().toArray(), nearDistance: camera.getNearDistance(), farDistance: camera.getFarDistance() });
		});
	}

	//==============================================================================
	// 해와 그림자의 줄.
	//==============================================================================
	#appendSunRows(parentElement) {
		const scene = this.#scene;
		const lightEnvironment = scene.getRenderer().getLightSet().getLightEnvironment();
		const degreesPerRadian = 180 / System.Math.PI;
		const direction = lightEnvironment.getSunDirection();
		const length = System.Math.max(System.Math.hypot(direction[0], direction[1], direction[2]), 0.000001);
		const angles = { azimuth: System.Math.atan2(-direction[0], -direction[2]) * degreesPerRadian, elevation: System.Math.asin(-direction[1] / length) * degreesPerRadian };
		const applyAngles = () => {
			const azimuth = angles.azimuth / degreesPerRadian;
			const elevation = angles.elevation / degreesPerRadian;
			const horizontal = System.Math.cos(elevation);
			scene.setSettings(SceneSection3D.light, { sunDirection: [-System.Math.sin(azimuth) * horizontal, -System.Math.sin(elevation), -System.Math.cos(azimuth) * horizontal].map((value) => roundValue(value, 5)) });
		};
		this.#appendSliderRow(parentElement, "azimuth", angles.azimuth, -180, 180, 1, (value) => {
			angles.azimuth = value;
			applyAngles();
		});
		this.#appendSliderRow(parentElement, "elevation", angles.elevation, -10, 90, 1, (value) => {
			angles.elevation = value;
			applyAngles();
		});
		this.#appendLightColorRows(parentElement, "color", "sunColor", lightEnvironment.getSunColor(), 10);
		const shadow = scene.getSettings(SceneSection3D.shadow);
		const isShadowed = shadow !== null && shadow.isEnabled !== false;
		this.#appendToggleRow(parentElement, "hasShadow", isShadowed, (isChecked) => scene.setSettings(SceneSection3D.shadow, { isEnabled: isChecked ? null : false }));
		if (isShadowed) {
			this.#appendSliderRow(parentElement, "shadowStrength", shadow.strength !== undefined ? shadow.strength : 0.6, 0, 1, 0.01, (value) => scene.setSettings(SceneSection3D.shadow, { strength: value }));
			appendEditorSelectRow(parentElement, readViewerText("shadowFilter"), System.Object.values(ShadowFilter), shadow.filter !== undefined ? shadow.filter : ShadowFilter.pcf3x3, (value) => scene.setSettings(SceneSection3D.shadow, { filter: value }));
		}
	}

	//==============================================================================
	// 빛의 세기와 빛깔 두 줄.
	//==============================================================================
	#appendLightColorRows(parentElement, colorTextName, settingName, color, maximumIntensity) {
		const lightColor = splitLightColor(color);
		const apply = () => {
			this.#scene.setSettings(SceneSection3D.light, { [settingName]: lightColor.tint.map((value) => roundValue(value * lightColor.intensity, 4)) });
		};
		this.#appendColorRow(parentElement, colorTextName, lightColor.tint, (value) => {
			lightColor.tint = value;
			apply();
		});
		this.#appendSliderRow(parentElement, "intensity", lightColor.intensity, 0, maximumIntensity, 0.01, (value) => {
			lightColor.intensity = value;
			apply();
		});
	}

	//==============================================================================
	// 바탕빛과 채움 빛의 줄.
	//==============================================================================
	#appendAmbientRows(parentElement) {
		const lightEnvironment = this.#scene.getRenderer().getLightSet().getLightEnvironment();
		this.#appendLightColorRows(parentElement, "skyColor", "skyColor", lightEnvironment.getSkyColor(), 3);
		this.#appendLightColorRows(parentElement, "groundColor", "groundColor", lightEnvironment.getGroundColor(), 3);
		this.#appendLightColorRows(parentElement, "fillColor", "fillColor", lightEnvironment.getFillLight().color, 5);
	}

	//==============================================================================
	// 환경과 배경의 줄.
	//==============================================================================
	#appendEnvironmentRows(parentElement) {
		const scene = this.#scene;
		const settings = this.#readSection(SceneSection3D.environment);
		const change = (values) => this.#runChange(() => scene.setSettings(SceneSection3D.environment, values));
		const kind = settings.file !== undefined || settings.faceFiles !== undefined ? ENVIRONMENT_FILE : (settings.sky !== undefined ? ENVIRONMENT_SKY : ENVIRONMENT_NONE);
		const kindList = kind === ENVIRONMENT_FILE ? [ENVIRONMENT_NONE, ENVIRONMENT_SKY, ENVIRONMENT_FILE] : [ENVIRONMENT_NONE, ENVIRONMENT_SKY];
		appendEditorSelectRow(parentElement, readViewerText("environmentKind"), kindList.map(readViewerText), readViewerText(kind), async (text) => {
			const nextKind = kindList.find((name) => readViewerText(name) === text);
			if (nextKind === ENVIRONMENT_NONE) {
				await change({ file: null, faceFiles: null, sky: null });
			}
			else if (nextKind === ENVIRONMENT_SKY) {
				await change({ file: null, faceFiles: null, sky: settings.sky !== undefined ? settings.sky : {} });
			}
			this.refreshSettings();
		});
		if (kind === ENVIRONMENT_FILE && settings.file !== undefined) {
			this.#appendInfoRow(parentElement, "environmentFile", settings.file);
		}
		if (kind !== ENVIRONMENT_NONE) {
			const degreesPerRadian = 180 / System.Math.PI;
			this.#appendSliderRow(parentElement, "exposure", settings.exposure !== undefined ? settings.exposure : 1, 0, 4, 0.01, (value) => change({ exposure: value }));
			this.#appendSliderRow(parentElement, "rotation", (settings.rotation !== undefined ? settings.rotation : 0) * degreesPerRadian, -180, 180, 1, (value) => change({ rotation: roundValue(value / degreesPerRadian, 5) }));
			this.#appendSliderRow(parentElement, "reflectionIntensity", settings.reflectionIntensity !== undefined ? settings.reflectionIntensity : 1, 0, 3, 0.01, (value) => change({ reflectionIntensity: value }));
			this.#appendToggleRow(parentElement, "isSkyVisible", settings.isSkyVisible === true, (isChecked) => change({ isSkyVisible: isChecked }));
			if (settings.isSkyVisible === true) {
				this.#appendSliderRow(parentElement, "skyBlur", settings.skyBlur !== undefined ? settings.skyBlur : 0, 0, 1, 0.01, (value) => change({ skyBlur: value }));
			}
		}
		const fog = scene.getSettings(SceneSection3D.fog);
		if (settings.isSkyVisible !== true || kind === ENVIRONMENT_NONE) {
			this.#appendColorRow(parentElement, "backgroundColor", settings.backgroundColor !== undefined ? settings.backgroundColor : [0, 0, 0], (value) => {
				change({ backgroundColor: value });
				if (scene.getSettings(SceneSection3D.fog) !== null) {
					scene.setSettings(SceneSection3D.fog, { color: value }); // 바닥이 배경으로 이어지게 안개도 같은 색으로.
				}
			});
			this.#appendSliderRow(parentElement, "backgroundAlpha", settings.backgroundAlpha !== undefined ? settings.backgroundAlpha : 1, 0, 1, 0.01, (value) => change({ backgroundAlpha: value }));
		}
		if (fog !== null) {
			this.#appendToggleRow(parentElement, "hasFog", fog.isEnabled !== false, (isChecked) => scene.setSettings(SceneSection3D.fog, { isEnabled: isChecked ? null : false }));
		}
	}

	//==============================================================================
	// 후처리의 줄.
	//==============================================================================
	#appendPostProcessRows(parentElement) {
		const scene = this.#scene;
		const written = scene.getSettings(SceneSection3D.postProcess);
		const isEnabled = written !== null && written.isEnabled !== false;
		const change = (values) => scene.setSettings(SceneSection3D.postProcess, values);
		this.#appendToggleRow(parentElement, "isEnabled", isEnabled, (isChecked) => change({ isEnabled: isChecked ? null : false }));
		if (!isEnabled) {
			return;
		}
		const readGroup = (name) => written[name] !== undefined ? written[name] : {};
		const readNumber = (group, name, defaultValue) => group[name] !== undefined ? group[name] : defaultValue;
		this.#appendSliderRow(parentElement, "exposure", readNumber(written, "exposure", 1), 0, 4, 0.01, (value) => change({ exposure: value }));
		appendEditorSelectRow(parentElement, readViewerText("toneMapping"), System.Object.values(ToneMapping), written.toneMapping !== undefined ? written.toneMapping : ToneMapping.aces, (value) => change({ toneMapping: value }));
		const bloom = readGroup("bloom");
		this.#appendToggleRow(parentElement, "hasBloom", bloom.isEnabled !== false, (isChecked) => change({ bloom: { isEnabled: isChecked } }));
		if (bloom.isEnabled !== false) {
			const thresholdName = bloom.levelCount !== undefined ? "threshold" : "thresholdStart";
			this.#appendSliderRow(parentElement, "bloomStrength", readNumber(bloom, "strength", 0.6), 0, 2, 0.01, (value) => change({ bloom: { strength: value } }));
			this.#appendSliderRow(parentElement, "bloomThreshold", readNumber(bloom, thresholdName, bloom.levelCount !== undefined ? 1 : 0.9), 0, 4, 0.01, (value) => change({ bloom: { [thresholdName]: value } }));
		}
		const ambientOcclusion = readGroup("ambientOcclusion");
		this.#appendToggleRow(parentElement, "hasAmbientOcclusion", ambientOcclusion.isEnabled === true, (isChecked) => change({ ambientOcclusion: { isEnabled: isChecked } }));
		if (ambientOcclusion.isEnabled === true) {
			this.#appendSliderRow(parentElement, "ambientOcclusionIntensity", readNumber(ambientOcclusion, "intensity", 0.5), 0, 1, 0.01, (value) => change({ ambientOcclusion: { intensity: value } }));
			this.#appendSliderRow(parentElement, "ambientOcclusionRadius", readNumber(ambientOcclusion, "radius", 0.5), 0.02, 2, 0.01, (value) => change({ ambientOcclusion: { radius: value } }));
		}
		const screenReflection = readGroup("screenReflection");
		this.#appendToggleRow(parentElement, "hasScreenReflection", screenReflection.isEnabled === true, (isChecked) => change({ screenReflection: { isEnabled: isChecked } }));
		const colorGrade = readGroup("colorGrade");
		this.#appendSliderRow(parentElement, "saturation", readNumber(colorGrade, "saturation", 1), 0, 2, 0.01, (value) => change({ colorGrade: { saturation: value } }));
		this.#appendSliderRow(parentElement, "contrast", readNumber(colorGrade, "contrast", 1), 0.5, 1.5, 0.01, (value) => change({ colorGrade: { contrast: value } }));
		this.#appendSliderRow(parentElement, "vignette", readNumber(written, "vignetteStrength", 0), 0, 1, 0.01, (value) => change({ vignetteStrength: value }));
		const fxaa = written.fxaa;
		this.#appendToggleRow(parentElement, "hasFxaa", fxaa !== undefined && fxaa.isEnabled !== false, (isChecked) => change({ fxaa: { isEnabled: isChecked } }));
	}

	//==============================================================================
	// 화면 바깥선의 줄.
	//==============================================================================
	#appendOutlineRows(parentElement) {
		const scene = this.#scene;
		const written = scene.getSettings(SceneSection3D.screenOutline);
		const isEnabled = written !== null && written.isEnabled !== false;
		this.#appendToggleRow(parentElement, "isEnabled", isEnabled, (isChecked) => scene.setSettings(SceneSection3D.screenOutline, { isEnabled: isChecked ? null : false }));
		if (!isEnabled) {
			return;
		}
		this.#appendSliderRow(parentElement, "outlineWidth", written.width !== undefined ? written.width : 2, 0, 10, 0.1, (value) => scene.setSettings(SceneSection3D.screenOutline, { width: value }));
	}
}


//==============================================================================
// 뷰어 실행.
//==============================================================================
applyEditorTheme();
const sceneViewer = new SceneViewer();
setEditorCommandHandler((commandId) => {
	sceneViewer.executeCommand(commandId);
}, (commandId) => sceneViewer.isCommandChecked(commandId));
System.sceneViewer = sceneViewer;
System.document.title = "vanilla.js - Scene Viewer";
sceneViewer.run();
