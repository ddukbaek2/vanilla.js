//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { isSameSceneValue, joinScenePath, MESH_PARAMETER_TABLE, writeSceneText } from "../../src/graphics3d/scene3ddocument.js";
import { readSceneModelFormat } from "../../src/graphics3d/scene3dfbx.js";
import { FoliageData } from "../../src/graphics3d/foliagedata.js";
import { TerrainData } from "../../src/graphics3d/terraindata.js";
import { AnimationBar, writePlaying } from "./animationbar.js";
import { AssetPanel } from "./assetpanel.js";
import { HierarchyPanel } from "./hierarchypanel.js";
import { InspectorPanel } from "./inspectorpanel.js";
import { parseId, readCameraView, readPlacement, writePlacements, writeWorldCamera } from "./placement.js";
import { isShapedObject, NameMaker, readList, readPrefabBytes, readSceneText, readValue, readWholeFileTable, SceneLayout, writeTransform, writeValue } from "./scenedata.js";
import { composePrefabFileName, createPrefab, isPrefabLooped, readPrefabName, unpackPrefab } from "./prefabedits.js";
import { SceneDocument, ViewMode } from "./scenedocument.js";
import * as SceneEdits from "./sceneedits.js";
import { canWriteFiles, chooseFiles, chooseFolder, chooseSaveHandle, downloadBlob, findOverwrittenPaths, readDroppedFiles, readFileName, readModelCredit, SCENE_FILE_SUFFIX, writeFolder, writeHandle } from "./scenefile.js";
import { addVector, clampValue, invertQuaternion, multiplyQuaternion, readBoundsCenter, readBoundsSize, rotateVector, roundValue, roundVector, subtractVector, uniteBounds } from "./scenemath.js";
import { composeSceneType, createFoliageType, createModelFoliageType, FIRST_FOLIAGE_PRESET_LIST, FOLIAGE_FILE_NAME, FOLIAGE_PRESET_LIST, FOLIAGE_TYPE_LIMIT, FOLIAGE_WIND, readBundledFoliageFile, readTypeList } from "./foliageassets.js";
import { FOLIAGE_BRUSH_LIST } from "./foliagetool.js";
import { createFirstLayers, createTerrainLayer, LAYER_PRESET_LIST, makeLayerName, readBundledTerrainFile, readLayerList, TERRAIN_FILE_NAME, TERRAIN_LAYER_LIMIT } from "./terrainassets.js";
import { TERRAIN_BRUSH_LIST } from "./terraintool.js";
import { ThumbnailMaker } from "./thumbnailmaker.js";
import { closePopup, createButton, createElement, openMenu } from "./viewercontrols.js";
import { askClearFoliage, askOverwrite, askTerrain, askTerrainResize, askUnsaved, chooseTemplate, createTemplateGrid, openShortcuts, showToast } from "./viewerdialog.js";
import { applyViewerStyle } from "./viewerstyle.js";
import { getViewerLanguage, readErrorText, readModelWarningText, readViewerText, setViewerLanguage } from "./viewertext.js";
import { ViewerToolbar } from "./viewertoolbar.js";
import { isTypingTarget, SceneViewport } from "./viewport.js";
import { CollisionView, NAVIGATION_FILE_NAME } from "./collisionview.js";
import { LightBakeError, LightBakeJob } from "./lightbakejob.js";
import { WalkMode } from "./walkmode.js";
import exampleSceneText from "./scenes/example.scene3d.json";
import emptySceneText from "./scenes/empty.scene3d.json";
import outdoorSceneText from "./scenes/outdoor.scene3d.json";
import studioSceneText from "./scenes/studio.scene3d.json";
import toonSceneText from "./scenes/toon.scene3d.json";
import realisticSceneText from "./scenes/realistic.scene3d.json";
import terrainSceneText from "./scenes/terrain.scene3d.json";
import examplePicture from "./scenes/example.webp";
import emptyPicture from "./scenes/empty.webp";
import outdoorPicture from "./scenes/outdoor.webp";
import studioPicture from "./scenes/studio.webp";
import toonPicture from "./scenes/toon.webp";
import realisticPicture from "./scenes/realistic.webp";
import terrainPicture from "./scenes/terrain.webp";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 도구에 든 씬. (주소 꼬리의 scene 에 이름으로도 준다, 새로 만들기의 시작 틀)
const BUILTIN_SCENE_TABLE = {
	empty: { textName: "emptyScene", jsonText: emptySceneText, picture: emptyPicture },
	studio: { textName: "studioScene", jsonText: studioSceneText, picture: studioPicture },
	outdoor: { textName: "outdoorScene", jsonText: outdoorSceneText, picture: outdoorPicture },
	terrain: { textName: "terrainScene", jsonText: terrainSceneText, picture: terrainPicture },
	toon: { textName: "toonScene", jsonText: toonSceneText, picture: toonPicture },
	realistic: { textName: "realisticScene", jsonText: realisticSceneText, picture: realisticPicture },
	example: { textName: "exampleScene", jsonText: exampleSceneText, picture: examplePicture },
};
const JSON_FILE_PATTERN = /\.json$/i; // 씬과 프리팹.
const MODEL_FILE_PATTERN = /\.(glb|vrm|fbx)$/i;
const VRM_FILE_PATTERN = /\.vrm$/i;
const TERRAIN_FILE_PATTERN = /\.terrain$/i;
const FOLIAGE_FILE_PATTERN = /\.foliage$/i;
const NAVIGATION_FILE_PATTERN = /\.navigation$/i;
const LEVEL_NAME_PATTERN = /[-_ ]?lod[-_ ]?(\d+)$/i; // 단계마다 나눈 모형 파일의 이름.
const BRUSH_TOOL_LIST = ["terrain", "foliage"];
const FOLIAGE_FILL_LIMIT = 60000; // 땅 전체에 심을 때 한 종류가 더 심을 수.
const NORMAL_PICTURE_PATTERN = /(normal|nrm|nor|_n)(?![a-z])/i; // 이름으로 알아보는 노멀 그림.
const MODEL_EXTENSION_LIST = [".glb", ".vrm", ".fbx"];
const ENVIRONMENT_FILE_PATTERN = /\.hdr$/i;
const TEXTURE_FILE_PATTERN = /\.(png|jpe?g|webp|tga|psd)$/i;
const TEXTURE_EXTENSION_LIST = [".png", ".jpg", ".jpeg", ".webp", ".tga", ".psd"];
const FIT_MARGIN = 1.15;
const START_VIEW_DROP = 0.16; // 시작 화면의 카드 위로 예시 장면이 보이게 내려다보는 몫. (거리의 비율)
const START_VIEW_SCALE = 1.5;
const NEW_TERRAIN_VIEW_SCALE = 0.62; // 새 지형을 보는 거리. (가장 긴 변의 배수)
const NEW_TERRAIN_VIEW_ELEVATION = 0.5; // 라디안.
const MAXIMUM_FRAME_SECONDS = 0.1; // 다른 탭에 다녀온 뒤 클립이 한꺼번에 뛰지 않게.
const STATISTICS_MILLISECONDS = 500;
const EDIT_CHORD_LIST = ["KeyO", "KeyS", "KeyZ", "KeyY", "KeyD", "KeyA", "KeyG", "Backspace"]; // 끄는 동안 받지 않는 단축키. (Ctrl 과 함께)
const EDIT_KEY_LIST = ["Space", "Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
const PHONE_WIDTH = 600;
const COMPACT_WIDTH = 900; // 이보다 좁으면 옆 칸이 화면 위로 덮는 서랍이 된다.
const MINIMUM_NATURAL_SIZE = 0.05; // 가장 긴 쪽이 이 사이를 벗어난 모델은 단위가 다른 것으로 보고 10 의 거듭제곱으로 맞춰 놓는다.
const MAXIMUM_NATURAL_SIZE = 40;
const LAYOUT_STORAGE_KEY = "vanilla.sceneEditor.layout";
const DEFAULT_LAYOUT = { hierarchy: 236, inspector: 308, assets: 176 };
const LAYOUT_LIMIT_TABLE = { hierarchy: [170, 460], inspector: [250, 560], assets: [120, 460] };
// 놓을 때 바닥에서 띄울 높이와 벽과 천장에서 띄울 틈. (빛, 프로브, 카메라, 벽의 면에 딱 붙은 빛은 그 벽을 비추지 못한다)
const RAISED_BOUNDS = { minimum: [-0.3, -1.6, -0.3], maximum: [0.3, 0.3, 0.3] };


//==============================================================================
// 씬 에디터. (물체와 모델과 빛을 놓아 씬을 짜고, 씬 파일로 저장한다)
// - 창은 DOM 이고, 화면은 Scene3D 가 캔버스에 바로 그린다. (엔진과 품질 단계 없이, 어디서나 같은 화면)
// - 주소 꼬리: ?scene=<씬 주소나 studio, toon, realistic 같은 도구의 씬>&model=<모델 주소>&clip=<클립 이름>&time=<초>&lang=<ko, en>&capture=1
//   scene 이나 model 이 있으면 고치는 칸을 접은 '보기' 로 연다.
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
	/** @private @type { SceneDocument } */ #document;
	/** @private @type { SceneViewport | null } */ #viewport;
	/** @private @type { ThumbnailMaker | null } */ #thumbnailMaker;
	/** @private @type { Map<string, object> } */ #thumbnailTable; // 카드의 번호표 → { source, url, ... }.
	/** @private @type { object | null } */ #modelFile; // 빈 자리에 끼운 모델. ({ name, bytes, address }, 씬을 바꿔도 이어 끼운다, address 는 주소에서 받은 모델의 주소이고 끌어다 놓은 것이면 null)
	/** @private @type { Map<string, File> } */ #droppedFileTable; // 이 씬을 열며, 그리고 연 뒤에 끌어다 놓은 파일. (경로 → 파일, 다른 씬을 열면 버린다)
	/** @private @type { FileSystemFileHandle | null } */ #fileHandle; // 저장이 덮어쓸 파일.
	/** @private @type { FileSystemDirectoryHandle | null } */ #folderHandle; // 저장이 씬과 파일들을 함께 쓰는 폴더.
	/** @private @type { Array<object> } */ #savedFolderList; // 이 씬을 저장한 폴더들. ({ handle, fileTable (경로 → 그 폴더에 마지막으로 쓴 것, 같으면 다시 쓰지 않는다) })
	/** @private @type { Map<string, any> } */ #diskFileTable; // 폴더로 저장한 것 말고 이 씬이 디스크에서 받거나 쓴 파일. (경로 → 그 내용)
	/** @private @type { Promise<boolean> | null } */ #savePromise; // 하고 있는 저장.
	/** @private @type { object } */ #clearSettings; // 오브젝트 아래의 폴리지를 지울 때 앞서 고른 범위. ({ heightAbove, margin } 미터)
	/** @private @type { string } */ #previousToolName; // 지형이나 폴리지 붓을 들기 앞의 도구.
	/** @private @type { boolean } */ #isEditing;
	/** @private @type { boolean } */ #isStarting; // 시작 화면이 떠 있는지.
	/** @private @type { object } */ #layout; // 칸의 크기.
	/** @private @type { object } */ #panelTable; // 칸을 폈는지.
	/** @private @type { HTMLElement | null } */ #appElement;
	/** @private @type { HierarchyPanel } */ #hierarchyPanel;
	/** @private @type { InspectorPanel } */ #inspectorPanel;
	/** @private @type { AssetPanel } */ #assetPanel;
	/** @private @type { AnimationBar } */ #animationBar;
	/** @private @type { ViewerToolbar } */ #toolbar;
	/** @private @type { CollisionView } */ #collisionView;
	/** @private @type { WalkMode | null } */ #walkMode;
	/** @private @type { HTMLElement } */ #bakeElement; // 굽는 동안의 진행.
	/** @private @type { LightBakeJob | null } */ #lightBake; // 굽는 중인 라이트맵.
	/** @private @type { HTMLElement } */ #startElement;
	/** @private @type { HTMLElement } */ #statusElement;
	/** @private @type { HTMLElement } */ #creditElement;
	/** @private @type { HTMLElement } */ #missingButton;
	/** @private @type { HTMLElement } */ #statisticsElement;
	/** @private @type { HTMLElement } */ #toastElement;
	/** @private @type { HTMLElement } */ #dropElement;
	/** @private @type { Set<string> } */ #dirtySet; // 다음 프레임에 맞출 까닭. ("open", "data", "selection", "files", "state")
	/** @private @type { object | null } */ #repeat; // 마지막 복제. ({ sourceIdList, copyIdList })
	/** @private @type { object | null } */ #assetDrag; // 끄는 애셋. ({ id, item })
	/** @private @type { { text: string, isError: boolean } } */ #status;
	/** @private @type { number } */ #previousTime;
	/** @private @type { number } */ #statisticsTime;

	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		this.#parameters = new System.URLSearchParams(System.location.search);
		this.#isCapture = this.#parameters.get("capture") === "1";
		this.#viewport = null;
		this.#thumbnailMaker = null;
		this.#thumbnailTable = new System.Map();
		this.#modelFile = null;
		this.#droppedFileTable = new System.Map();
		this.#fileHandle = null;
		this.#folderHandle = null;
		this.#savedFolderList = [];
		this.#diskFileTable = new System.Map();
		this.#savePromise = null;
		this.#previousToolName = "move";
		this.#clearSettings = { heightAbove: 2, margin: 0.2 };
		this.#isEditing = true;
		this.#isStarting = false;
		this.#layout = readStoredLayout();
		this.#panelTable = { hierarchy: true, inspector: true, assets: true };
		this.#appElement = null;
		this.#dirtySet = new System.Set();
		this.#repeat = null;
		this.#assetDrag = null;
		this.#walkMode = null;
		this.#lightBake = null;
		this.#status = { text: "", isError: false };
		this.#previousTime = 0;
		this.#statisticsTime = 0;
		this.#canvas = System.document.createElement("canvas");
		this.#canvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;display:block;outline:none;";
		this.#webGL2RenderingContext = this.#canvas.getContext("webgl2", { antialias: true, stencil: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
		this.#document = new SceneDocument(this.#webGL2RenderingContext, (reason) => this.#dirtySet.add(reason), (error) => this.#reportError(error));
	}

	//==============================================================================
	// 실행.
	//==============================================================================
	async run() {
		const language = this.#parameters.get("lang");
		setViewerLanguage(language !== null ? language : (System.navigator.language.startsWith("ko") ? "ko" : "en"));
		const isGiven = this.#parameters.get("scene") !== null || this.#parameters.get("model") !== null;
		if (this.#isCapture) {
			System.__sceneReady = false;
			System.document.body.appendChild(this.#canvas);
		}
		else {
			applyViewerStyle();
			this.#isEditing = !isGiven && System.innerWidth >= PHONE_WIDTH; // 폰은 보기가 처음이다. (시작 틀을 고르면 편집으로 간다)
			this.#isStarting = !isGiven;
			if (System.innerWidth < COMPACT_WIDTH) {
				this.#panelTable = { hierarchy: false, inspector: false, assets: false };
			}
			if (this.#webGL2RenderingContext !== null) {
				this.#viewport = new SceneViewport(this.#document, this.#canvas, this.#webGL2RenderingContext, {
					duplicate: () => this.#duplicate(true), contextMenu: (clientX, clientY, id) => this.#openContextMenu(clientX, clientY, id), frameSelection: () => this.executeCommand("frameSelection"),
					fitModel: () => this.executeCommand("fitModel"), isLocked: (id) => this.#isLocked(id), stateChanged: () => this.#dirtySet.add("state"),
				});
				this.#collisionView = new CollisionView(this.#document, {
					changed: () => this.#showBakeProgress(), baked: (result) => this.#storeBaked(result),
					failed: (reason) => this.#toast(typeof reason === "string" ? readViewerText(reason) : reason.message, { isError: true }),
				});
				this.#viewport.setShapeReader(() => [...this.#collisionView.readShapeItems(), ...this.#walkMode.readShapeItems()]);
				this.#thumbnailMaker = new ThumbnailMaker(this.#webGL2RenderingContext);
				this.buildLayout();
				this.#listenInput();
			}
		}
		if (this.#webGL2RenderingContext === null) {
			System.document.body.appendChild(createElement("p", "", { text: readViewerText("noWebGL2") }));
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
		const sceneAddress = this.#parameters.get("scene") !== null ? this.#parameters.get("scene") : (this.#isStarting ? "example" : "studio");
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
		const slotName = this.#document.getScene() !== null ? this.#findSlotName() : null;
		if (slotName === null) {
			return;
		}
		const clipName = this.#parameters.get("clip");
		const clipTime = this.#parameters.get("time");
		if (clipName !== null || clipTime !== null) {
			const path = ["objects", { name: slotName }, "animation"];
			const written = readValue(this.#document.getData(), path);
			const animation = { ...(written !== undefined ? written : {}), isPlaying: !this.#isCapture };
			if (clipName !== null) {
				animation.clip = clipName;
			}
			if (clipTime !== null) {
				animation.time = System.Number(clipTime);
			}
			this.#document.amend(writeValue(this.#document.getData(), path, animation));
		}
	}

	//==============================================================================
	// 고정한 화면 내기. (헤드리스로 같은 화면을 찍을 때, 셰이더를 다 지은 뒤 그리고 알린다)
	//==============================================================================
	#finishCapture() {
		const scene = this.#document.getScene();
		if (scene === null) {
			return; // 읽지 못함. (__sceneError 에 글이 있다)
		}
		scene.getRenderer().setAsyncProgramBuild(false);
		const drawFixedFrame = () => {
			const canvas = this.#canvas;
			canvas.width = System.Math.max(1, System.Math.round(canvas.clientWidth * System.devicePixelRatio));
			canvas.height = System.Math.max(1, System.Math.round(canvas.clientHeight * System.devicePixelRatio));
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

	getDocument() {
		return this.#document;
	}

	getViewport() {
		return this.#viewport;
	}

	isEditing() {
		return this.#isEditing;
	}

	getCollisionView() {
		return this.#collisionView;
	}

	getWalkMode() {
		return this.#walkMode;
	}

	readSceneName() {
		const source = this.#document.getSource();
		return source !== null ? source.name : "";
	}

	//==============================================================================
	// 창 구성. (언어를 바꾸면 다시 짓는다)
	//==============================================================================
	buildLayout() {
		closePopup();
		if (this.#walkMode !== null) {
			this.#walkMode.stop();
		}
		if (this.#appElement !== null) {
			this.#appElement.remove();
		}
		const execute = (commandId, value) => this.executeCommand(commandId, value);
		this.#hierarchyPanel = new HierarchyPanel(this.#document, {
			execute: execute, contextMenu: (clientX, clientY, id) => this.#openContextMenu(clientX, clientY, id), rename: (id, name) => this.#rename(id, name), isLocked: (id) => this.#isLocked(id),
			reparent: (idList, parentName, beforeName) => this.#reparent(idList, parentName, beforeName),
			setVisible: (nameList, isVisible) => this.#document.change(isVisible ? "show" : "hide", SceneEdits.setVisible(this.#document.getData(), nameList, isVisible)),
			setLocked: (nameList, isLocked) => this.#setLocked(nameList, isLocked),
		});
		this.#inspectorPanel = new InspectorPanel(this.#document, this.#viewport, {
			execute: execute, rename: (id, name) => this.#rename(id, name), chooseFile: (kind, receive) => this.#chooseAssetFile(kind, receive), changeBrush: (values) => this.#changeBrush(values), readTerrainPicture: (path) => this.#readTerrainPicture(path),
			changeFoliageBrush: (values) => this.#changeFoliageBrush(values), readFoliagePicture: (level) => this.#readFoliagePicture(level),
			getCollisionView: () => this.#collisionView,
			writePlaying: (data, name, isPlaying) => writePlaying(this.#document, data, name, isPlaying), writeCameraFit: (data, name, isFitted) => this.#writeCameraFit(data, name, isFitted),
		});
		this.#assetPanel = new AssetPanel(this.#document, {
			execute: execute, click: (id) => this.#clickAsset(id), drag: (id, clientX, clientY) => this.#dragAsset(id, clientX, clientY), drop: (id) => this.#dropAsset(id), cancelDrag: () => this.#cancelAssetDrag(),
			contextMenu: (clientX, clientY, id) => this.#openContextMenu(clientX, clientY, id), readThumbnail: (id) => this.#readThumbnail(id), readModelPathList: () => this.#readModelPathList(), readPrefabPathList: () => this.#readPrefabPathList(),
		});
		this.#animationBar = new AnimationBar(this.#document);
		this.#toolbar = new ViewerToolbar(this);
		this.#startElement = this.#createStartElement();
		this.#toastElement = createElement("div", "toastList");
		this.#dropElement = createElement("div", "dropCover", { hidden: true }, [createElement("strong", "", { text: readViewerText("dropTitle") }), createElement("span", "", { text: readViewerText("dropHint") })]);
		this.#statusElement = createElement("span", "statusText", { role: "status" });
		this.#missingButton = createButton({ icon: "warning", text: "", className: "missingButton", click: () => this.executeCommand("findMissingFiles") });
		this.#creditElement = createElement("span", "creditText");
		this.#statisticsElement = createElement("span", "statisticsText");
		if (this.#walkMode === null) {
			this.#walkMode = new WalkMode(this.#viewport, () => this.#endWalk());
		}
		else {
			this.#walkMode.refreshText();
		}
		this.#bakeElement = createElement("div", "bakeBar", { hidden: true, role: "status" }, [createElement("span", "bakeText"), createElement("div", "bakeTrack", {}, [createElement("div", "bakeAmount")]), createButton({ text: readViewerText("cancel"), className: "small", click: () => this.executeCommand("cancelBake") })]);
		const viewportHolder = createElement("div", "viewportHolder", {}, [this.#viewport.getElement(), this.#walkMode.getElement(), this.#bakeElement, this.#toolbar.getViewBarElement(), this.#animationBar.getElement(), this.#startElement, this.#toastElement, this.#dropElement]);
		const center = createElement("main", "centerColumn", {}, [viewportHolder, this.#createSplitter("assets"), this.#assetPanel.getElement()]);
		const statusBar = createElement("footer", "statusBar", {}, [this.#statusElement, this.#missingButton, this.#creditElement, this.#statisticsElement]);
		this.#appElement = createElement("div", "app", {}, [
			this.#toolbar.getElement(),
			createElement("div", "body", {}, [this.#hierarchyPanel.getElement(), this.#createSplitter("hierarchy"), center, this.#createSplitter("inspector"), this.#inspectorPanel.getElement(), createElement("div", "drawerShade", { onclick: () => this.#closeDrawers() })]),
			statusBar,
		]);
		System.document.body.appendChild(this.#appElement);
		this.#applyLayout();
		this.#showStatus(this.#status.text, this.#status.isError);
		this.#refreshAll(true);
	}

	//==============================================================================
	// 시작 화면. (시작 틀과 열기, 뒤에는 예시 장면)
	//==============================================================================
	#createStartElement() {
		return createElement("div", "startPanel", { hidden: true }, [
			createElement("header", "", {}, [createElement("h1", "", { text: readViewerText("startTitle") }), createButton({ icon: "close", title: readViewerText("close"), click: () => this.#closeStart() })]),
			createElement("p", "", { text: readViewerText("startText") }),
			createTemplateGrid(this.#readTemplateList(), (id) => this.executeCommand("newFromTemplate", id)),
			createElement("div", "startButtons", {}, [createButton({ icon: "open", text: readViewerText("openFiles"), className: "", click: () => this.executeCommand("openFiles") }), createElement("span", "", { text: readViewerText("startDropHint") })]),
		]);
	}

	#readTemplateList() {
		return System.Object.keys(BUILTIN_SCENE_TABLE).map((id) => ({ id: id, text: readViewerText(BUILTIN_SCENE_TABLE[id].textName), detail: readViewerText(BUILTIN_SCENE_TABLE[id].textName + "Detail"), picture: BUILTIN_SCENE_TABLE[id].picture }));
	}

	#closeStart() {
		this.#leaveStart();
		if (this.#document.getScene() !== null) {
			this.#useModeCamera();
			if (this.#isEditing) {
				this.#viewport.getCamera().setFreeView(this.#readOpeningView());
			}
		}
	}

	#leaveStart() {
		if (this.#isStarting) {
			this.#isStarting = false;
			this.#viewport.setEditing(this.#isEditing);
		}
		this.#applyLayout();
	}

	//==============================================================================
	// 칸의 크기와 접힘.
	//==============================================================================
	#createSplitter(name) {
		const splitter = createElement("div", "splitter " + name + "Splitter", { role: "separator", tabindex: "0", "aria-orientation": name === "assets" ? "horizontal" : "vertical", "aria-label": readViewerText("resizePanel", [readViewerText(name)]) });
		const change = (size) => {
			const [minimum, maximum] = LAYOUT_LIMIT_TABLE[name];
			this.#layout = { ...this.#layout, [name]: System.Math.round(clampValue(size, minimum, maximum)) };
			this.#applyLayout();
			System.localStorage.setItem(LAYOUT_STORAGE_KEY, System.JSON.stringify(this.#layout));
		};
		let press = null;
		splitter.addEventListener("pointerdown", (pointerEvent) => {
			press = { x: pointerEvent.clientX, y: pointerEvent.clientY, size: this.#layout[name] };
			splitter.setPointerCapture(pointerEvent.pointerId);
		});
		splitter.addEventListener("pointermove", (pointerEvent) => {
			if (press !== null) {
				change(press.size + (name === "hierarchy" ? pointerEvent.clientX - press.x : (name === "inspector" ? press.x - pointerEvent.clientX : press.y - pointerEvent.clientY)));
			}
		});
		splitter.addEventListener("pointerup", () => {
			press = null;
		});
		splitter.addEventListener("dblclick", () => change(DEFAULT_LAYOUT[name]));
		splitter.addEventListener("keydown", (keyboardEvent) => {
			const step = { ArrowLeft: name === "inspector" ? 12 : -12, ArrowRight: name === "inspector" ? -12 : 12, ArrowUp: 12, ArrowDown: -12 }[keyboardEvent.key];
			if (step !== undefined) {
				keyboardEvent.preventDefault();
				keyboardEvent.stopPropagation();
				change(this.#layout[name] + step);
			}
		});
		return splitter;
	}

	isPanelOpen(name) {
		return this.#panelTable[name];
	}

	#isCompact() {
		return System.innerWidth < COMPACT_WIDTH;
	}

	#closeDrawers() {
		this.#panelTable = { hierarchy: false, inspector: false, assets: false };
		this.#applyLayout();
	}

	#applyLayout() {
		if (this.#appElement === null) {
			return;
		}
		const app = this.#appElement;
		app.classList.toggle("isViewing", !this.#isEditing);
		app.classList.toggle("isStarting", this.#isStarting);
		app.classList.toggle("isWalking", this.#walkMode.isWalking());
		app.classList.toggle("isCompact", this.#isCompact());
		for (const name of System.Object.keys(this.#layout)) {
			app.style.setProperty("--" + name, this.#layout[name] + "px");
			app.classList.toggle("has" + name[0].toUpperCase() + name.slice(1), this.#isEditing && this.#panelTable[name]);
		}
		this.#startElement.hidden = !this.#isStarting;
		this.#dirtySet.add("state");
	}

	//==============================================================================
	// 메뉴의 내용.
	//==============================================================================
	readMenus() {
		const document = this.#document;
		const command = (id, shortcut, options = {}) => ({ text: readViewerText(id), shortcut: shortcut, click: () => this.executeCommand(id, options.value), ...options });
		const hasSelection = document.getSelection().length > 0;
		const hasObjects = document.getSelectedObjectNameList().length > 0;
		const hasPrefabs = document.getSelectedObjectNameList().some((name) => document.getLayout().findObject(name).prefab !== undefined);
		const editOnly = (itemList) => this.#isEditing ? itemList : [];
		const cameraNameList = readList(document.getData(), "cameras").map((camera) => camera.name);
		return [
			{ name: "file", itemList: [
				command("newScene", "Alt+N"), command("openFiles", "Ctrl+O"), command("importModels"), command("importPrefabs"), null,
				command("save", "Ctrl+S"), command("saveAs", "Ctrl+Shift+S"), command("saveFolder"), null,
				command("downloadScene"), command("downloadImage"), null, command("resetScene"),
			] },
			...editOnly([
				{ name: "edit", itemList: [
					{ ...command("undo", "Ctrl+Z", { isDisabled: !document.canUndo() }) }, { ...command("redo", "Ctrl+Shift+Z", { isDisabled: !document.canRedo() }) }, null,
					command("duplicate", "Ctrl+D", { isDisabled: !hasSelection }), command("repeatDuplicate", "Ctrl+Shift+D", { isDisabled: !hasSelection }), command("rename", "F2", { isDisabled: !hasSelection }), command("delete", "Delete", { isDisabled: !hasSelection }), command("selectAll", "Ctrl+A"), null,
					command("group", "Ctrl+G", { isDisabled: !hasObjects }), command("ungroup", "Ctrl+Shift+G", { isDisabled: !hasObjects }), null,
					command("createPrefab", undefined, { isDisabled: !hasObjects }), command("unpackPrefab", undefined, { isDisabled: !hasPrefabs }), command("unpackPrefabCompletely", undefined, { isDisabled: !hasPrefabs }), null, command("dropToFloor", "End", { isDisabled: !hasSelection }), command("clearFoliageUnder", undefined, { isDisabled: !hasObjects }), command("useSizeAsGrid", undefined, { isDisabled: !hasObjects }), null,
					command("addColliders", undefined, { isDisabled: !hasObjects }), command("addAllColliders"), command("bakeNavigation"), null,
					command("bakeLightmap", undefined, { isDisabled: this.#lightBake !== null }), command("saveLightBake"), command("loadLightmap"), command("removeLightmap", undefined, { isDisabled: typeof document.getData().lightmap !== "string" }),
				] },
				{ name: "add", itemList: this.#readAddItems() },
			]),
			{ name: "view", itemList: [
				...(this.#isEditing ? [command("frameSelection", "F"), command("frameAll", "Home")] : [command("fitModel", "F")]), null,
				...[ViewMode.shaded, ViewMode.unlit, ViewMode.wireframe].map((mode) => command("shading." + mode, undefined, { isChecked: document.getViewMode() === mode })), null,
				...cameraNameList.map((name) => ({ text: readViewerText("lookThroughNamed", [name]), isChecked: this.#viewport.getCamera().getCameraName() === name, click: () => this.executeCommand("lookThrough", name) })),
				...editOnly([
					{ ...command("freeView"), isChecked: this.#viewport.getCamera().isFree() }, null, { ...command("toggleGrid", "G"), isChecked: this.#viewport.isGridShown() },
					{ ...command("toggleColliders", "C"), isChecked: this.#collisionView.isColliderShown() }, { ...command("toggleNavigation", "N"), isChecked: this.#collisionView.isNavigationShown() }, null,
					...["hierarchy", "assets", "inspector"].map((name) => ({ text: readViewerText("panel." + name), isChecked: this.#panelTable[name], click: () => this.executeCommand("panel." + name) })),
				]), null,
				command("walk", "T"), { ...command("toggleViewMode", "Tab") }, command("fullscreen"),
			] },
			{ name: "language", itemList: [{ text: "한국어", isChecked: getViewerLanguage() === "ko", click: () => this.executeCommand("language.ko") }, { text: "English", isChecked: getViewerLanguage() === "en", click: () => this.executeCommand("language.en") }] },
			{ name: "help", itemList: [command("shortcuts", "?")] },
		];
	}

	#readAddItems() {
		const add = (id, text, icon) => ({ text: text, icon: icon, click: () => this.#clickAsset(id) });
		return [
			...System.Object.keys(MESH_PARAMETER_TABLE).map((type) => add("mesh:" + type, readViewerText("mesh." + type), "mesh")), null,
			add("create:pointLight", readViewerText("pointLight"), "light"), add("create:spotLight", readViewerText("spotLight"), "spot"), add("create:probe", readViewerText("probe"), "probe"), null,
			add("create:colliderBox", readViewerText("colliderBox"), "collider"), add("create:navigationVolume", readViewerText("navigationVolume"), "navigation"), null,
			{ text: readViewerText("createTerrain"), icon: "terrain", click: () => this.executeCommand("createTerrain") }, { text: readViewerText("createFoliage"), icon: "foliage", click: () => this.executeCommand("createFoliage") }, null,
			{ text: readViewerText("cameraFromView"), icon: "camera", click: () => this.executeCommand("cameraFromView") }, add("create:empty", readViewerText("emptyObject"), "folder"), null,
			{ text: readViewerText("importModels"), icon: "model", click: () => this.executeCommand("importModels") },
		];
	}

	#openContextMenu(clientX, clientY, id) {
		const anchor = { left: clientX, right: clientX, top: clientY, bottom: clientY - 4 };
		const item = (commandId, shortcut, icon, value) => ({ text: readViewerText(commandId), shortcut: shortcut, icon: icon, click: () => this.executeCommand(commandId, value) });
		const kind = id !== null ? parseId(id).kind : null;
		const key = id !== null ? parseId(id).key : null;
		if (kind === null || kind === "sun") {
			openMenu(this.#readAddItems(), anchor);
			return;
		}
		if (kind === "material") {
			openMenu([
				{ text: readViewerText("assignMaterial"), icon: "material", isDisabled: this.#document.getSelectedObjectNameList().length === 0, click: () => this.executeCommand("assignMaterial", key) },
				{ text: readViewerText("duplicate"), icon: "duplicate", click: () => this.executeCommand("duplicateMaterial", key) }, null,
				{ text: readViewerText("delete"), icon: "trash", isDangerous: true, click: () => this.executeCommand("deleteMaterial", key) },
			], anchor);
			return;
		}
		if (kind === "prefab") {
			openMenu([
				item("selectPrefabInstances", undefined, "prefab", key), { ...item("replacePrefab", undefined, undefined, key), isDisabled: this.#document.getSelectedObjectNameList().length === 0 },
				{ ...item("savePrefabFile", undefined, "save", key), isDisabled: this.#document.getFileBytes(key) === null },
			], anchor);
			return;
		}
		const isObject = kind === "object";
		const object = isObject ? this.#document.getLayout().findObject(key) : null;
		openMenu([
			item("frameSelection", "F", "focus"), ...(kind === "camera" ? [item("lookThrough", undefined, "eye", key), item("matchView", undefined, "camera", key)] : []), ...(kind === "light" ? [item("convertLight", undefined, "light")] : []), item("rename", "F2", "edit"), item("duplicate", "Ctrl+D", "duplicate"), item("repeatDuplicate", "Ctrl+Shift+D"),
			...(isObject ? [null, item("group", "Ctrl+G", "folder"), ...(this.#document.getLayout().getChildNameList(key).length > 0 || SceneEdits.readAttachedIdList(this.#document.getData(), key).length > 0 ? [item("ungroup", "Ctrl+Shift+G")] : []), item("addEmptyChild", undefined, undefined, key), item("createPrefab", undefined, "prefab"), ...(object.prefab !== undefined ? [item("unpackPrefab", undefined, "unlink"), item("unpackPrefabCompletely")] : []), item("dropToFloor", "End", "floor"), item(object.isVisible === false ? "show" : "hide", "H", object.isVisible === false ? "eye" : "eyeOff"), item(this.#isLocked(id) ? "unlock" : "lock", undefined, this.#isLocked(id) ? "unlock" : "lock"), ...(object.model !== undefined ? [item("replaceModel", undefined, "open", key)] : [])] : [item("dropToFloor", "End", "floor")]),
			null, { ...item("delete", "Delete", "trash"), isDangerous: true },
		], anchor);
	}

	//==============================================================================
	// 명령 하나 하기.
	//==============================================================================
	/**
	 * @param { string } commandId - 명령 이름.
	 * @param { any } [value] - 명령에 딸린 값.
	 * @returns { any } 끝을 기다릴 수 있는 명령이면 Promise.
	 */
	executeCommand(commandId, value) {
		const [group, name] = commandId.split(".");
		const document = this.#document;
		const viewport = this.#viewport;
		switch (group) {
			case "tool": {
				if (name === "terrain") {
					return this.#useTerrainTool();
				}
				if (name === "foliage") {
					return this.#useFoliageTool();
				}
				viewport.setTool(name);
				return;
			}
			case "brush": {
				this.#changeBrush({ brush: name });
				return this.#useTerrainTool();
			}
			case "foliageBrush": {
				this.#changeFoliageBrush({ brush: name });
				return this.#useFoliageTool();
			}
			case "createFoliage": {
				return this.#chooseNewFoliage();
			}
			case "addFoliageType": {
				return value.pathList !== undefined ? this.#addFoliageModels(value.name, value.pathList) : this.#addFoliagePreset(value.name, value.preset);
			}
			case "importFoliageModels": {
				return this.#importFoliageModels(value);
			}
			case "removeFoliageType": {
				return this.#removeFoliageType(value.name, value.index);
			}
			case "addFoliageLevel": {
				return this.#changeFoliageLevels("addFoliageLevel", value.name, value.index, (levels) => [...levels, { level: { model: value.path }, distance: levels.length > 0 ? roundValue(levels[levels.length - 1].distance * 2.5, 0) : 100 }]);
			}
			case "removeFoliageLevel": {
				return this.#changeFoliageLevels("removeFoliageLevel", value.name, value.index, (levels) => levels.filter((level, index) => index !== value.levelIndex));
			}
			case "fillFoliage": {
				return this.#fillFoliage(value);
			}
			case "clearFoliage": {
				return this.#clearFoliage(value);
			}
			case "clearFoliageUnder": {
				return this.#clearFoliageUnder();
			}
			case "clearUnfitFoliage": {
				return this.#clearUnfitFoliage(value);
			}
			case "snapFoliage": {
				return this.#snapFoliage(value);
			}
			case "createTerrain": {
				return this.#chooseNewTerrain();
			}
			case "resizeTerrain": {
				return this.#resizeTerrain(value);
			}
			case "addTerrainLayer": {
				return this.#addTerrainLayer(value.name, value.preset, value.path !== undefined ? value.path : null);
			}
			case "removeTerrainLayer": {
				return this.#removeTerrainLayer(value.name, value.index);
			}
			case "shading": {
				document.setViewMode(name);
				this.#dirtySet.add("state");
				return;
			}
			case "mode": {
				this.#setEditing(name === "edit");
				return;
			}
			case "panel": {
				const isOpening = !this.#panelTable[name];
				this.#panelTable = { ...(this.#isCompact() ? { hierarchy: false, inspector: false, assets: false } : this.#panelTable), [name]: isOpening };
				this.#applyLayout();
				return;
			}
			case "language": {
				setViewerLanguage(name);
				this.buildLayout();
				if (this.#document.getScene() !== null) {
					this.#showReady();
				}
				return;
			}
			case "newScene": {
				return this.#chooseNewScene();
			}
			case "newFromTemplate": {
				return this.#createFromTemplate(value);
			}
			case "openFiles": {
				return this.#openChosenFiles();
			}
			case "importModels": {
				return this.#importModels();
			}
			case "importPrefabs": {
				return this.#importPrefabs();
			}
			case "savePrefabFile": {
				return this.#savePrefabFile(value);
			}
			case "findPrefabAsset": {
				if (!this.#panelTable.assets) {
					this.executeCommand("panel.assets");
				}
				this.#assetPanel.showPrefab(value);
				return;
			}
			case "findMissingFiles": {
				return this.#findMissingFiles();
			}
			case "save": {
				return this.#queueSave(() => this.#save(false));
			}
			case "saveAs": {
				return this.#queueSave(() => this.#save(true));
			}
			case "saveFolder": {
				return this.#queueSave(() => this.#saveFolder());
			}
			case "downloadScene": {
				this.downloadScene();
				return;
			}
			case "downloadImage": {
				this.downloadImage();
				return;
			}
			case "resetScene": {
				return this.#resetScene();
			}
			case "undo": {
				document.undo();
				return;
			}
			case "redo": {
				document.redo();
				return;
			}
			case "fitModel":
			case "frameSelection": {
				if (this.#isEditing) {
					this.#frameSelection();
				}
				else {
					this.fitModel();
				}
				return;
			}
			case "frameAll": {
				this.#frameBounds(document.getScene().getBounds());
				return;
			}
			case "toggleGrid": {
				viewport.setGridShown(!viewport.isGridShown());
				this.#dirtySet.add("state");
				return;
			}
			case "toggleColliders": {
				this.#collisionView.setColliderShown(!this.#collisionView.isColliderShown());
				this.#dirtySet.add("state");
				if (this.#collisionView.isColliderShown() && this.#collisionView.countShapes() === 0) {
					this.#tellNoCollider();
				}
				return;
			}
			case "toggleNavigation": {
				this.#collisionView.setNavigationShown(!this.#collisionView.isNavigationShown());
				this.#dirtySet.add("state");
				if (this.#collisionView.isNavigationShown() && this.#collisionView.readMesh() === null && !this.#collisionView.isBaking()) {
					this.#toast(readViewerText("navigationNotBaked"), { key: "navigation", action: { text: readViewerText("bakeNavigation"), click: () => this.executeCommand("bakeNavigation") } });
				}
				return;
			}
			case "bakeNavigation": {
				if (this.#collisionView.countShapes() === 0) {
					this.#tellNoCollider();
					return;
				}
				this.#collisionView.setNavigationShown(true);
				this.#collisionView.startBake();
				this.#dirtySet.add("state");
				return;
			}
			case "bakeLightmap": {
				this.#bakeLightmap().catch((error) => this.#toast(readErrorText(error), { isError: true, key: "lightBake" }));
				return;
			}
			case "saveLightBake": {
				this.#saveLightBake().catch((error) => this.#toast(readErrorText(error), { isError: true, key: "lightBake" }));
				return;
			}
			case "loadLightmap": {
				this.#loadLightmap().catch((error) => this.#toast(readErrorText(error), { isError: true, key: "lightBake" }));
				return;
			}
			case "removeLightmap": {
				const { lightmap, lightProbes, ...rest } = this.#document.getData();
				this.#document.change("removeLightmap", rest);
				return;
			}
			case "cancelBake": {
				if (this.#lightBake !== null) {
					this.#lightBake.cancel();
				}
				else {
					this.#collisionView.cancelBake();
				}
				this.#dirtySet.add("state");
				return;
			}
			case "addColliders":
			case "addAllColliders": {
				this.#addColliders(commandId === "addColliders" ? document.getLayout().readRootNameList(document.getSelectedObjectNameList()).flatMap((entry) => document.getLayout().readBranchNameList(entry)) : null);
				return;
			}
			case "walk": {
				this.#startWalk();
				return;
			}
			case "toggleLocal": {
				this.changeSnap({ isLocal: !viewport.getSnapSettings().isLocal });
				return;
			}
			case "toggleViewMode": {
				this.#setEditing(!this.#isEditing);
				return;
			}
			case "togglePlaying": {
				this.#animationBar.togglePlaying();
				return;
			}
			case "fullscreen": {
				if (System.document.fullscreenElement !== null) {
					System.document.exitFullscreen();
				}
				else {
					System.document.documentElement.requestFullscreen().catch(() => {});
				}
				return;
			}
			case "shortcuts": {
				openShortcuts();
				return;
			}
			case "openAddMenu": {
				openMenu(this.#readAddItems(), value);
				return;
			}
			case "lookThrough": {
				viewport.getCamera().setCameraName(value !== undefined ? value : null);
				this.#dirtySet.add("state");
				return;
			}
			case "freeView": {
				viewport.getCamera().setCameraName(null);
				this.#dirtySet.add("state");
				return;
			}
			default: {
				this.#executeEdit(commandId, value);
			}
		}
	}

	//==============================================================================
	// 고른 것에 하는 명령.
	//==============================================================================
	#executeEdit(commandId, value) {
		const document = this.#document;
		const data = document.getData();
		const layout = document.getLayout();
		const selection = document.getSelection();
		const nameList = document.getSelectedObjectNameList();
		const apply = (label, edited) => document.change(label, edited.data, { selection: edited.selection });
		switch (commandId) {
			case "duplicate": {
				this.#duplicate();
				return;
			}
			case "repeatDuplicate": {
				this.#repeatDuplicate();
				return;
			}
			case "delete": {
				if (selection.length === 1 && selection[0].startsWith("material:")) {
					this.#executeEdit("deleteMaterial", selection[0].slice(9));
				}
				else if (selection.length > 0) {
					apply("delete", SceneEdits.remove(data, layout, selection));
				}
				return;
			}
			case "selectAll": {
				document.setSelection(layout.getObjects().filter((object) => !this.#isLocked("object:" + object.name)).map((object) => "object:" + object.name));
				return;
			}
			case "rename": {
				if (selection.length > 0) {
					this.#hierarchyPanel.startRename(selection[selection.length - 1]);
				}
				return;
			}
			case "group": {
				if (nameList.length > 0) {
					const bounds = this.#viewport.getPicker().getBranchBounds(nameList);
					const center = bounds !== null ? readBoundsCenter(bounds) : [0, 0, 0];
					apply("group", SceneEdits.group(data, layout, nameList, readViewerText("groupName"), bounds !== null ? [center[0], bounds.minimum[1], center[2]] : center));
				}
				return;
			}
			case "ungroup": {
				if (nameList.length > 0) {
					apply("ungroup", SceneEdits.ungroup(data, layout, nameList));
				}
				return;
			}
			case "convertLight": {
				this.#convertLights(selection);
				return;
			}
			case "addEmptyChild": {
				apply("add", SceneEdits.addObjects(data, [{ name: readViewerText("emptyName"), parent: value }]));
				return;
			}
			case "dropToFloor": {
				this.#dropToFloor();
				return;
			}
			case "useSizeAsGrid": {
				const bounds = nameList.length > 0 ? this.#viewport.getPicker().getBranchBounds(nameList) : null;
				if (bounds !== null) {
					const size = readBoundsSize(bounds);
					this.changeSnap({ moveStep: roundValue(System.Math.max(size[0], size[2]), 3), isMoveSnapped: true });
					this.#toast(readViewerText("gridSizeChanged", [roundValue(System.Math.max(size[0], size[2]), 3)]));
				}
				return;
			}
			case "show":
			case "hide": {
				document.change(commandId, SceneEdits.setVisible(data, nameList, commandId === "show"));
				return;
			}
			case "toggleVisible": {
				if (nameList.length > 0) {
					const isVisible = nameList.every((name) => layout.findObject(name).isVisible !== false);
					document.change(isVisible ? "hide" : "show", SceneEdits.setVisible(data, nameList, !isVisible));
				}
				return;
			}
			case "lock":
			case "unlock": {
				this.#setLocked(nameList, commandId === "lock");
				return;
			}
			case "cameraFromView":
			case "matchView": {
				this.#writeViewCamera(commandId === "matchView" ? value : null);
				return;
			}
			case "newMaterial": {
				const targetNameList = value !== undefined ? value : [];
				const added = SceneEdits.addMaterial(data, SceneEdits.createMaterial(readViewerText("materialNewName"), SceneEdits.readDefaultMaterialType(data)));
				document.change("newMaterial", SceneEdits.assignMaterial(added.data, targetNameList, added.name), targetNameList.length === 0 ? { selection: ["material:" + added.name] } : {});
				return;
			}
			case "separateMaterial": {
				const materialName = layout.findObject(value[0]).material;
				const material = materialName !== undefined ? readValue(data, ["materials", { name: materialName }]) : undefined;
				if (material !== undefined) {
					const added = SceneEdits.addMaterial(data, material);
					document.change("separateMaterial", SceneEdits.assignMaterial(added.data, value, added.name));
				}
				return;
			}
			case "duplicateMaterial": {
				const added = SceneEdits.addMaterial(data, readValue(data, ["materials", { name: value }]));
				document.change("duplicate", added.data, { selection: ["material:" + added.name] });
				return;
			}
			case "assignMaterial": {
				document.change("assignMaterial", SceneEdits.assignMaterial(data, nameList, value));
				return;
			}
			case "deleteMaterial": {
				document.change("delete", SceneEdits.removeMaterial(data, value), { selection: selection.filter((id) => id !== "material:" + value) });
				return;
			}
			case "replaceModel": {
				this.#replaceModel(value);
				return;
			}
			case "createPrefab":
			case "replacePrefab": {
				if (nameList.length > 0) {
					this.#createPrefab(nameList, commandId === "replacePrefab" ? value : null);
				}
				return;
			}
			case "unpackPrefab":
			case "unpackPrefabCompletely": {
				this.#unpackPrefabs(nameList, commandId === "unpackPrefabCompletely");
				return;
			}
			case "selectPrefabInstances": {
				document.setSelection(layout.getObjects().filter((object) => object.prefab === value).map((object) => "object:" + object.name));
				return;
			}
			default: {
				System.console.warn("모르는 명령: " + commandId);
			}
		}
	}

	//==============================================================================
	// 고른 것을 프리팹 파일로 만들고, 그 자리에 놓은 것으로 바꾸기. (path 를 주면 그 프리팹을 갈아 끼운다)
	//==============================================================================
	#createPrefab(nameList, replacedPath) {
		const document = this.#document;
		let data = document.getData();
		let layout = document.getLayout();
		const rootNameList = layout.readRootNameList(nameList);
		let rootName = rootNameList[0];
		if (rootNameList.length > 1) {
			const bounds = this.#viewport.getPicker().getBranchBounds(rootNameList);
			const center = bounds !== null ? readBoundsCenter(bounds) : [0, 0, 0];
			const grouped = SceneEdits.group(data, layout, rootNameList, replacedPath !== null ? readPrefabName(replacedPath) : readViewerText("prefabNewName"), bounds !== null ? [center[0], bounds.minimum[1], center[2]] : center);
			data = grouped.data;
			rootName = grouped.selection[0].slice(7);
			layout = new SceneLayout();
			layout.setData(data);
		}
		const path = replacedPath !== null ? replacedPath : document.makeFilePath(composePrefabFileName(rootName));
		const created = createPrefab(data, layout, rootName, path);
		const bytes = new System.TextEncoder().encode(created.text);
		if (isPrefabLooped(readPrefabBytes(bytes, path), document.readPrefab)) {
			this.#toast(readViewerText("prefabLooped", [readPrefabName(path)]), { isError: true });
			return;
		}
		document.change(replacedPath !== null ? "replacePrefab" : "createPrefab", created.data, { selection: ["object:" + rootName], fileList: [{ path: path, bytes: bytes }] });
		const instanceCount = readList(created.data, "objects").filter((object) => object.prefab === path).length;
		this.#toast(replacedPath !== null ? readViewerText("prefabReplaced", [readPrefabName(path), instanceCount]) : readViewerText("prefabCreated", [readPrefabName(path)]));
		this.#assetPanel.showPrefab(path);
	}

	//==============================================================================
	// 프리팹 풀기. (isWhole 이면 안에 든 프리팹까지 모두)
	//==============================================================================
	#unpackPrefabs(nameList, isWhole) {
		const document = this.#document;
		let data = document.getData();
		const waitingList = [...nameList];
		while (waitingList.length > 0) {
			const name = waitingList.shift();
			const object = readValue(data, ["objects", { name: name }]);
			const prefab = object.prefab !== undefined ? document.readPrefab(object.prefab) : null;
			if (prefab === null) {
				continue;
			}
			const knownNameSet = new System.Set(readList(data, "objects").map((entry) => entry.name));
			data = unpackPrefab(data, name, prefab);
			if (isWhole) {
				waitingList.push(name, ...readList(data, "objects").map((entry) => entry.name).filter((entry) => !knownNameSet.has(entry)));
			}
		}
		document.change(isWhole ? "unpackPrefabCompletely" : "unpackPrefab", data);
	}

	changeSnap(values) {
		this.#viewport.setSnapSettings(values);
		this.#dirtySet.add("state");
	}

	//==============================================================================
	// 하이어라키에서 끌어 놓기. (물체는 차례까지, 카메라와 반사 프로브는 부모만, 이름 없는 빛은 빛을 단 물체로 바꿔 옮긴다)
	//==============================================================================
	#reparent(idList, parentName, beforeName) {
		const document = this.#document;
		const converted = SceneEdits.convertLights(document.getData(), idList, this.#readLightName);
		const layout = new SceneLayout();
		layout.setData(converted.data);
		const attached = SceneEdits.attach(converted.data, layout, converted.selection, parentName);
		const nameList = converted.selection.filter((id) => id.startsWith("object:")).map((id) => id.slice(7));
		document.change("reparent", SceneEdits.reparent(attached, layout, nameList, parentName, beforeName), { selection: converted.selection });
	}

	#readLightName = (isSpot) => readViewerText(isSpot ? "spotLightNewName" : "pointLightNewName");

	//==============================================================================
	// 이름 없는 빛을 빛을 단 물체로 바꾸기. (이름과 부모를 가질 수 있게)
	//==============================================================================
	#convertLights(idList) {
		const converted = SceneEdits.convertLights(this.#document.getData(), idList, this.#readLightName);
		this.#document.change("convertLight", converted.data, { selection: converted.selection });
	}

	#rename(id, name) {
		if (parseId(id).kind === "light") {
			const converted = SceneEdits.convertLights(this.#document.getData(), [id], () => name.trim());
			this.#document.change("rename", converted.data, { selection: converted.selection });
			return;
		}
		const renamed = SceneEdits.rename(this.#document.getData(), id, name);
		this.#document.change("rename", renamed.data, { selection: this.#document.getSelection().map((entry) => entry === id ? renamed.id : entry) });
		const camera = this.#viewport.getCamera();
		if (id === "camera:" + camera.getCameraName()) {
			camera.setCameraName(parseId(renamed.id).key);
		}
	}

	//==============================================================================
	// 잠그기. (화면에서 눌러 골라지지 않게, 파일에는 도구만의 칸 editor 로 적는다)
	//==============================================================================
	#isLocked(id) {
		const object = id.startsWith("object:") ? this.#document.getLayout().findObject(id.slice(7)) : null;
		return object !== null && object.editor !== undefined && object.editor.isLocked === true;
	}

	#setLocked(nameList, isLocked) {
		const nameSet = new System.Set(nameList);
		const data = this.#document.getData();
		const objects = readList(data, "objects").map((object) => {
			if (!nameSet.has(object.name)) {
				return object;
			}
			const { editor, ...rest } = object;
			const { isLocked: removed, ...restEditor } = editor !== undefined ? editor : {};
			const nextEditor = isLocked ? { ...restEditor, isLocked: true } : restEditor;
			return System.Object.keys(nextEditor).length > 0 ? { ...rest, editor: nextEditor } : rest;
		});
		this.#document.change(isLocked ? "lock" : "unlock", { ...data, objects: objects });
	}

	//==============================================================================
	// 복제. (Alt 로 끄는 동안이면 그 끌기에 든다)
	//==============================================================================
	#duplicate(isInDrag = false) {
		const document = this.#document;
		const sourceIdList = this.#viewport.readMovableIdList();
		if (sourceIdList.length === 0) {
			return;
		}
		const duplicated = SceneEdits.duplicate(document.getData(), document.getLayout(), sourceIdList);
		if (isInDrag) {
			document.preview(duplicated.data, duplicated.selection);
		}
		else {
			document.change("duplicate", duplicated.data, { selection: duplicated.selection });
		}
		this.#repeat = { sourceIdList: sourceIdList, copyIdList: duplicated.selection };
	}

	//==============================================================================
	// 앞의 복제와 같은 간격, 같은 돌림으로 한 번 더. (울타리와 계단처럼 이어 놓기)
	//==============================================================================
	#repeatDuplicate() {
		const document = this.#document;
		const viewport = this.#viewport;
		const selection = document.getSelection();
		const repeat = this.#repeat;
		const isContinued = repeat !== null && repeat.copyIdList.length === selection.length && repeat.copyIdList.every((id) => selection.includes(id)) && repeat.sourceIdList.every((id) => readPlacement(document.getData(), document.getLayout(), id, viewport.readBounds) !== null);
		if (!isContinued) {
			this.#duplicate();
			return;
		}
		const read = (id) => readPlacement(document.getData(), document.getLayout(), id, viewport.readBounds);
		const duplicated = SceneEdits.duplicate(document.getData(), document.getLayout(), repeat.copyIdList);
		const changeTable = new System.Map(duplicated.selection.map((id, index) => {
			const [source, copy] = [read(repeat.sourceIdList[index]), read(repeat.copyIdList[index])];
			const turn = multiplyQuaternion(copy.rotation, invertQuaternion(source.rotation));
			const step = rotateVector(turn, subtractVector(copy.position, source.position));
			return [id, { position: roundVector(addVector(copy.position, step), 4), rotation: multiplyQuaternion(turn, copy.rotation), scale: copy.scale.map((value, axis) => source.scale[axis] !== 0 ? roundValue(value * value / source.scale[axis], 4) : value) }];
		}));
		const layout = new SceneLayout();
		layout.setData(duplicated.data);
		document.change("repeatDuplicate", writePlacements(duplicated.data, layout, changeTable, viewport.readBounds), { selection: duplicated.selection });
		this.#repeat = { sourceIdList: repeat.copyIdList, copyIdList: duplicated.selection };
	}

	//==============================================================================
	// 바닥에 놓기. (아래에 다른 물체가 있으면 그 위에, 없으면 높이 0 에)
	//==============================================================================
	#dropToFloor() {
		const document = this.#document;
		const picker = this.#viewport.getPicker();
		const layout = document.getLayout();
		const changeTable = new System.Map();
		for (const id of this.#viewport.readMovableIdList()) {
			const placement = readPlacement(document.getData(), layout, id, this.#viewport.readBounds);
			const isObject = id.startsWith("object:");
			const branchNameSet = new System.Set(isObject ? layout.readBranchNameList(id.slice(7)) : []);
			const bounds = isObject ? picker.getBranchBounds([id.slice(7)]) : null;
			const bottom = bounds !== null ? bounds.minimum[1] : placement.position[1];
			const center = bounds !== null ? readBoundsCenter(bounds) : placement.position;
			const hit = picker.pick({ origin: [center[0], (bounds !== null ? bounds.maximum[1] : bottom) + 0.001, center[2]], direction: [0, -1, 0] }, (name) => branchNameSet.has(name));
			changeTable.set(id, { position: roundVector([placement.position[0], placement.position[1] + (hit !== null ? hit.point[1] : 0) - bottom, placement.position[2]], 4) });
		}
		document.change("dropToFloor", writePlacements(document.getData(), layout, changeTable, this.#viewport.readBounds));
	}

	//==============================================================================
	// 보기와 고치기 바꾸기.
	//==============================================================================
	#setEditing(isEditing) {
		if (isEditing === this.#isEditing) {
			return;
		}
		this.#isEditing = isEditing;
		this.#isStarting = false;
		this.#viewport.setEditing(isEditing);
		this.#useModeCamera();
		if (!isEditing) {
			this.#document.setSelection([]);
		}
		this.#toolbarRebuild();
		this.#applyLayout();
		this.#refreshAll(true); // 보기에서는 고치는 칸을 맞추지 않았다.
	}

	#toolbarRebuild() {
		// 메뉴의 갈래가 바뀌어 막대를 다시 짓는다.
		const [topBar, viewBar] = [this.#toolbar.getElement(), this.#toolbar.getViewBarElement()];
		this.#toolbar = new ViewerToolbar(this);
		topBar.replaceWith(this.#toolbar.getElement());
		viewBar.replaceWith(this.#toolbar.getViewBarElement());
		this.#toolbar.refresh();
	}

	//==============================================================================
	// 보기는 문서의 카메라로, 고치기는 자유 시점으로.
	//==============================================================================
	#useModeCamera() {
		const camera = this.#viewport.getCamera();
		if (this.#isEditing) {
			camera.setCameraName(null);
			return;
		}
		camera.setCameraName(this.#readActiveCameraName());
	}

	#readActiveCameraName() {
		const data = this.#document.getData();
		const nameList = readList(data, "cameras").map((camera) => camera.name);
		return nameList.includes(data.activeCamera) ? data.activeCamera : (nameList.length > 0 ? nameList[0] : "main");
	}

	//==============================================================================
	// 화면에 다 들게.
	//==============================================================================
	#frameBounds(bounds) {
		if (bounds !== null) {
			this.#viewport.getCamera().frameBounds(bounds);
		}
	}

	#frameSelection() {
		const document = this.#document;
		const selection = document.getSelection().filter((id) => !id.startsWith("material:") && id !== "sun");
		let bounds = this.#viewport.getPicker().getBranchBounds(document.getSelectedObjectNameList());
		for (const id of selection.filter((entry) => !entry.startsWith("object:") || bounds === null)) {
			const placement = readPlacement(document.getData(), document.getLayout(), id, this.#viewport.readBounds);
			bounds = uniteBounds(bounds, { minimum: placement.position.map((value) => value - 0.5), maximum: placement.position.map((value) => value + 0.5) });
		}
		this.#frameBounds(bounds !== null ? bounds : document.getScene().getBounds());
	}

	//==============================================================================
	// 카메라와 그림자를 모델 크기에 맞추기. (보기에서, 씬 파일에도 저절로 맞추기로 적는다)
	//==============================================================================
	fitModel() {
		const document = this.#document;
		if (document.getScene() !== null) {
			document.change("fitModel", this.#writeCameraFit(document.getData(), this.#readActiveCameraName(), true), { isView: true });
		}
	}

	#writeCameraFit(data, cameraName, isFitted) {
		const path = ["cameras", { name: cameraName }];
		const camera = readValue(data, path);
		if (!isFitted) {
			// 지금 맞춰진 자리에서 손으로 잇게 값을 적는다.
			const { fit, ...rest } = camera;
			const view = readCameraView(camera, this.#document.getLayout(), this.#viewport.readBounds);
			return writeValue(data, path, writeWorldCamera({ ...rest, eyePosition: roundVector(view.eye, 4), targetPosition: roundVector(view.target, 4), ...(camera.upDirection !== undefined ? { upDirection: view.up } : {}) }, this.#document.getLayout()));
		}
		const slotName = this.#findSlotName();
		const fit = { margin: FIT_MARGIN };
		if (slotName !== null && this.#document.getLayout().findObject(slotName).model !== undefined) {
			fit.object = slotName;
		}
		const { nearDistance, farDistance, ...rest } = camera !== undefined ? camera : { name: cameraName };
		const nextCamera = { ...rest, fit: fit };
		let result = camera !== undefined ? writeValue(data, path, nextCamera) : { ...data, cameras: [...readList(data, "cameras"), nextCamera] };
		if (data.shadow !== undefined && data.shadow !== null) {
			const { extent, focusPosition, nearDistance: shadowNear, farDistance: shadowFar, ...shadow } = data.shadow;
			result = { ...result, shadow: shadow };
		}
		return result;
	}

	//==============================================================================
	// 지금 보는 자리를 카메라로 담기. (이름을 주면 그 카메라를, 없으면 새 카메라를)
	//==============================================================================
	#writeViewCamera(cameraName) {
		const document = this.#document;
		const frame = this.#viewport.getFrame();
		const values = { fieldOfView: roundValue(frame.fieldOfView, 5), eyePosition: roundVector(frame.eye, 4), targetPosition: roundVector(frame.target, 4) };
		if (frame.isOrthographic) {
			System.Object.assign(values, { isOrthographic: true, orthographicHeight: roundValue(frame.orthographicHeight, 4) });
		}
		if (cameraName === null) {
			const added = SceneEdits.addCamera(document.getData(), { name: readViewerText("cameraNewName"), ...values });
			document.change("cameraFromView", added.data, { selection: added.selection });
			this.#toast(readViewerText("cameraAdded", [parseId(added.selection[0]).key]));
			return;
		}
		const { fit, isOrthographic, orthographicHeight, upDirection, ...rest } = readValue(document.getData(), ["cameras", { name: cameraName }]);
		document.change("matchView", writeValue(document.getData(), ["cameras", { name: cameraName }], writeWorldCamera({ ...rest, ...values }, document.getLayout())));
	}

	//==============================================================================
	// 누름과 끌어다 놓기 듣기.
	//==============================================================================
	#listenInput() {
		let dragDepth = 0;
		System.addEventListener("dragenter", (dragEvent) => {
			dragEvent.preventDefault();
			dragDepth += 1;
			this.#dropElement.hidden = false;
		});
		System.addEventListener("dragleave", () => {
			dragDepth = System.Math.max(0, dragDepth - 1);
			this.#dropElement.hidden = dragDepth === 0;
		});
		System.addEventListener("dragover", (dragEvent) => {
			dragEvent.preventDefault();
		});
		System.addEventListener("drop", async (dragEvent) => {
			dragEvent.preventDefault();
			dragDepth = 0;
			this.#dropElement.hidden = true;
			const point = [dragEvent.clientX, dragEvent.clientY];
			await this.openFiles(await readDroppedFiles(dragEvent.dataTransfer), point);
		});
		System.addEventListener("keydown", (keyboardEvent) => this.#keyDown(keyboardEvent));
		System.addEventListener("resize", () => this.#applyLayout());
		System.addEventListener("beforeunload", (unloadEvent) => {
			if (isTypingTarget(System.document.activeElement)) {
				System.document.activeElement.blur(); // 적던 값까지 고친 것으로 친다.
			}
			if (this.#document.isDirty()) {
				unloadEvent.preventDefault();
			}
		});
	}

	#keyDown(keyboardEvent) {
		if (System.document.querySelector("dialog[open]") !== null) {
			return;
		}
		const isCommandKey = keyboardEvent.ctrlKey || keyboardEvent.metaKey;
		const code = keyboardEvent.code;
		const isTyping = isTypingTarget(keyboardEvent.target);
		if (this.#isDragging() && (isCommandKey ? EDIT_CHORD_LIST : EDIT_KEY_LIST).includes(code)) {
			keyboardEvent.preventDefault(); // 끄는 동안에는 문서를 바꾸는 단축키를 받지 않는다. (Esc 로 물리거나 놓은 뒤에)
			return;
		}
		const run = (commandId, value) => {
			keyboardEvent.preventDefault();
			this.executeCommand(commandId, value);
		};
		if (isCommandKey && (code === "KeyO" || code === "KeyS")) {
			if (isTyping) {
				keyboardEvent.target.blur(); // 적던 값까지 담는다.
			}
			run(code === "KeyO" ? "openFiles" : (keyboardEvent.shiftKey ? "saveAs" : "save"));
			return;
		}
		if (isTyping || this.#viewport.isFlying()) {
			return;
		}
		if (keyboardEvent.altKey && code === "KeyN") {
			run("newScene");
			return;
		}
		const isOnControl = keyboardEvent.target instanceof System.Element && keyboardEvent.target.closest("button, [role=slider], [role=separator]") !== null;
		if (!isCommandKey && !isOnControl && code === "Space") {
			run("togglePlaying");
			return;
		}
		if (!isCommandKey && !isOnControl && code === "Tab" && !keyboardEvent.shiftKey && (keyboardEvent.target === System.document.body || keyboardEvent.target.closest(".sceneViewport, .treeScroll") !== null)) {
			run("toggleViewMode");
			return;
		}
		if (keyboardEvent.key === "?") {
			run("shortcuts");
			return;
		}
		if (!isCommandKey && !keyboardEvent.altKey && code === "KeyF") {
			run("fitModel");
			return;
		}
		if (!isCommandKey && !keyboardEvent.altKey && code === "KeyT" && !this.#viewport.isBusy()) {
			run("walk");
			return;
		}
		if (!this.#isEditing) {
			return;
		}
		if (isCommandKey) {
			const commandId = { KeyZ: keyboardEvent.shiftKey ? "redo" : "undo", KeyY: "redo", KeyD: keyboardEvent.shiftKey ? "repeatDuplicate" : "duplicate", KeyA: "selectAll", KeyG: keyboardEvent.shiftKey ? "ungroup" : "group", Backspace: "delete" }[code];
			if (commandId !== undefined) {
				run(commandId);
			}
			return;
		}
		if (keyboardEvent.altKey) {
			return;
		}
		if (this.#viewport.getToolName() === "foliage" && this.#useFoliageKey(keyboardEvent)) {
			return;
		}
		if (code === "Escape") {
			if (!this.#viewport.cancelDrag() && !this.#document.isInteracting()) {
				this.#document.setSelection([]);
			}
			return;
		}
		if (this.#viewport.getToolName() === "terrain" && this.#useBrushKey(keyboardEvent)) {
			return;
		}
		const commandId = { KeyB: "tool.terrain", KeyP: "tool.foliage", KeyQ: "tool.look", KeyW: "tool.move", KeyE: "tool.rotate", KeyR: "tool.scale", KeyX: "toggleLocal", KeyG: "toggleGrid", KeyC: "toggleColliders", KeyN: "toggleNavigation", KeyH: "toggleVisible", Delete: "delete", Backspace: "delete", F2: "rename", End: "dropToFloor", Home: "frameAll" }[code];
		if (commandId !== undefined && !this.#viewport.isBusy()) {
			run(commandId);
			return;
		}
		// 화살표로 한 칸씩. (화면에서 본 바닥의 앞뒤와 좌우, Shift 는 위아래)
		const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[code];
		if (direction !== undefined && !isOnControl && this.#document.getSelection().length > 0) {
			keyboardEvent.preventDefault();
			this.#nudge(direction, keyboardEvent.shiftKey);
		}
	}

	//==============================================================================
	// 화면이나 애셋을 끌고 있는지. (날아다니기는 뺀다)
	//==============================================================================
	#isDragging() {
		return this.#assetDrag !== null || (this.#viewport.isBusy() && !this.#viewport.isFlying());
	}

	//==============================================================================
	// 끌던 것을 놓을 때까지. (늦게 끝난 읽기가 끌기를 끊지 않게)
	//==============================================================================
	async #waitUntilReleased() {
		while (this.#isDragging()) {
			await new System.Promise((resolve) => System.requestAnimationFrame(resolve));
		}
	}

	#tellNoCollider() {
		this.#toast(readViewerText("walkNoCollider"), { key: "collider", ...(this.#isEditing ? { action: { text: readViewerText("addAllColliders"), click: () => this.executeCommand("addAllColliders") } } : {}) });
	}

	//==============================================================================
	// 충돌이 없는 물체들에 저절로 정하는 충돌 주기. (null 이면 씬 전체, 이미 적은 것은 그대로)
	//==============================================================================
	#addColliders(nameList) {
		const document = this.#document;
		const nameSet = nameList !== null ? new System.Set(nameList) : null;
		let count = 0;
		const objects = readList(document.getData(), "objects").map((object) => {
			if (object.collider !== undefined || (nameSet !== null && !nameSet.has(object.name)) || (object.mesh === undefined && object.model === undefined && object.terrain === undefined)) {
				return object;
			}
			count += 1;
			return { ...object, collider: {} };
		});
		if (count > 0) {
			document.change("addColliders", { ...document.getData(), objects: objects });
			this.#collisionView.setColliderShown(true);
		}
		this.#toast(readViewerText("collidersAdded", [count]), { key: "collider" });
	}

	//==============================================================================
	// 걸어 보기. (고치는 표시를 감추고 걷다가, 끝나면 앞의 시점으로 돌아간다)
	//==============================================================================
	#startWalk() {
		if (this.#walkMode.isWalking() || this.#document.getScene() === null || this.#document.isFrozen() || this.#viewport.getFrame() === null) {
			return;
		}
		this.#leaveStart();
		closePopup();
		let reason = null;
		try {
			reason = this.#walkMode.start(this.#document.getScene());
		}
		catch (error) {
			this.#toast(readErrorText(error), { isError: true }); // 지을 수 없는 충돌의 물체 이름이 들어 있다.
			return;
		}
		if (reason === "walkNoCollider") {
			this.#tellNoCollider();
			return;
		}
		if (reason !== null) {
			this.#toast(readViewerText(reason), { isError: true });
			return;
		}
		this.#viewport.setEditing(false);
		this.#applyLayout();
	}

	#endWalk() {
		this.#viewport.setEditing(this.#isEditing);
		this.#applyLayout();
	}

	//==============================================================================
	// 굽는 진행과 구운 것 담기. (파일과 경로와 지문이 되돌리기 한 칸이다, 둘을 함께 구우면 라이트맵의 진행이 보인다)
	//==============================================================================
	#showBakeProgress() {
		const isBaking = this.#lightBake !== null || this.#collisionView.isBaking();
		if (this.#bakeElement.hidden === isBaking) {
			this.#dirtySet.add("state");
		}
		this.#bakeElement.hidden = !isBaking;
		const percent = System.Math.floor((this.#lightBake !== null ? this.#lightBake.getProgress() : this.#collisionView.getBakeProgress()) * 100);
		this.#bakeElement.firstChild.textContent = readViewerText(this.#lightBake !== null ? "lightBakeProgress" : "bakeProgress", [percent]);
		this.#bakeElement.querySelector(".bakeAmount").style.width = percent + "%";
	}

	#storeBaked({ bytes, sourceHash, tileCount, polygonCount, seconds }) {
		const document = this.#document;
		const navigation = document.getData().navigation;
		const isKnown = navigation !== undefined && typeof navigation.file === "string";
		const path = isKnown ? navigation.file : document.makeNewFilePath(NAVIGATION_FILE_NAME);
		document.change("bakeNavigation", { ...document.getData(), navigation: { ...navigation, file: path, sourceHash: sourceHash } }, { fileList: [{ path: joinScenePath("", path), bytes: bytes }] });
		this.#dirtySet.add("state");
		this.#toast(polygonCount > 0 ? readViewerText("navigationBaked", [polygonCount.toLocaleString("en"), tileCount, seconds.toFixed(1), (bytes.length / 1024).toFixed(0)]) : readViewerText("bakeEmpty"), { isError: polygonCount === 0, key: "navigation" });
	}

	//==============================================================================
	// 라이트맵을 바로 구워 걸기. (굽는 셈은 명령줄 도구와 같은 것을 wasm 으로 지어 워커가 한다, 걸기는 구운 파일을 불러올 때와 같다)
	//==============================================================================
	async #bakeLightmap() {
		const document = this.#document;
		if (this.#lightBake !== null) {
			return;
		}
		await document.waitUntilIdle();
		const scene = document.getScene();
		if (scene === null || this.#lightBake !== null) {
			return;
		}
		const sceneText = scene.createLightBakeScene().toJsonText();
		const description = System.JSON.parse(sceneText);
		const isEmpty = description.objects.length === 0;
		if (isEmpty || (description.lightProbes === undefined && !description.objects.some((object) => object.receivesLightmap !== false))) {
			this.#toast(readViewerText(isEmpty ? "lightBakeEmpty" : "lightBakeNoReceiver"), { isError: true, key: "lightBake" });
			return;
		}
		const fileNameList = LightBakeJob.readFileNames(description);
		const missingList = fileNameList.filter((name) => document.getFileBytes(name) === null);
		if (missingList.length > 0) {
			this.#toast(readViewerText("lightBakeFileMissing", [missingList.join(", ")]), { isError: true, key: "lightBake" });
			return;
		}
		const startTime = System.performance.now();
		const lightBake = new LightBakeJob(sceneText, new System.Map(fileNameList.map((name) => [name, document.getFileBytes(name)])), () => this.#showBakeProgress());
		this.#lightBake = lightBake;
		this.#showBakeProgress();
		let result = null;
		try {
			result = await lightBake.run();
		}
		catch (error) {
			const { fileName } = error;
			this.#toast(error instanceof LightBakeError && fileName !== "" ? readViewerText("lightBakeFileFailed", [fileName]) : readViewerText("lightBakeFailed"), { isError: true, key: "lightBake" });
			System.console.warn(error);
		}
		finally {
			this.#lightBake = null;
			this.#showBakeProgress();
			this.#dirtySet.add("state");
		}
		if (result === null) {
			return;
		}
		// 끌거나 붓질하는 중이면 손을 뗀 뒤에 건다.
		while (this.#viewport.isBusy() || document.isInteracting() || document.isTerrainStroking() || document.isFoliageStroking() || document.isFrozen()) {
			await new System.Promise((resolve) => System.requestAnimationFrame(resolve));
		}
		if (document.getScene() !== scene) {
			return; // 그 사이에 다른 씬을 열었다.
		}
		const seconds = (System.performance.now() - startTime) / 1000;
		const isStale = !scene.isReady() || !scene.isStreamed() || scene.createLightBakeScene().toJsonText() !== sceneText;
		this.#applyLightmap("bakeLightmap", result.fileList.map(({ name, bytes }) => ({ path: `baked/${name}`, bytes: bytes })));
		const warningName = isStale ? "lightmapBakedStale" : result.hasOverlap ? "lightmapBakedOverlap" : null;
		this.#toast(warningName !== null ? readViewerText(warningName) : readViewerText("lightmapBaked", [result.lightmapCount, result.probeCount, seconds.toFixed(1)]), { key: "lightBake" });
	}

	//==============================================================================
	// 라이트맵 굽기 자료 내려받기. (명령줄 도구 tools/lightbaker.mjs 로 구울 때, 안의 파일은 씬 파일에서 본 자리)
	//==============================================================================
	async #saveLightBake() {
		const document = this.#document;
		await document.waitUntilIdle();
		if (document.getScene() === null) {
			return;
		}
		const text = document.getScene().createLightBakeScene().toJsonText();
		const objectCount = System.JSON.parse(text).objects.length;
		if (objectCount === 0) {
			this.#toast(readViewerText("lightBakeEmpty"), { isError: true, key: "lightBake" });
			return;
		}
		const fileName = this.readSceneName() + ".lightbake.json";
		downloadBlob(new System.Blob([text], { type: "application/json" }), fileName);
		this.#toast(readViewerText("lightBakeSaved", [objectCount, fileName]), { key: "lightBake" });
	}

	//==============================================================================
	// 구운 라이트맵 걸기. (구운 폴더의 파일을 모두 골라 baked 폴더의 것으로 넣는다, 프로브 파일이 있으면 함께)
	//==============================================================================
	async #loadLightmap() {
		const chosenList = await chooseFiles({ extensions: [".json", ".ktx2", ".png", ".glb"], isMultiple: true });
		if (chosenList.length === 0) {
			return;
		}
		const fileList = await System.Promise.all(chosenList.map(async ({ file }) => ({ path: `baked/${file.name}`, bytes: new System.Uint8Array(await file.arrayBuffer()) })));
		if (!fileList.some((entry) => entry.path === "baked/lightmap.json")) {
			this.#toast(readViewerText("lightmapFileMissing"), { isError: true, key: "lightBake" });
			return;
		}
		this.#applyLightmap("loadLightmap", fileList);
		this.#toast(readViewerText("lightmapLoaded"), { key: "lightBake" });
	}

	#applyLightmap(label, fileList) {
		const { lightProbes, ...rest } = this.#document.getData();
		const hasProbes = fileList.some((entry) => entry.path === "baked/lightprobes.json");
		this.#document.change(label, { ...rest, lightmap: "baked/lightmap.json", ...(hasProbes ? { lightProbes: "baked/lightprobes.json" } : {}) }, { fileList: fileList });
	}

	#nudge([x, y], isVertical) {
		const document = this.#document;
		const viewport = this.#viewport;
		const { right } = viewport.getFrame();
		const isAlongX = System.Math.abs(right[0]) >= System.Math.abs(right[2]);
		const screenRight = isAlongX ? [System.Math.sign(right[0]), 0, 0] : [0, 0, System.Math.sign(right[2])];
		const screenForward = [screenRight[2], 0, -screenRight[0]];
		const step = viewport.getSnapSettings().isMoveSnapped ? viewport.getSnapSettings().moveStep : 0.05;
		const move = [0, 1, 2].map((axis) => (screenRight[axis] * x + (isVertical ? (axis === 1 ? y : 0) : screenForward[axis] * y)) * step);
		const changeTable = new System.Map(viewport.readMovableIdList().map((id) => [id, { position: roundVector(addVector(readPlacement(document.getData(), document.getLayout(), id, viewport.readBounds).position, move), 4) }]));
		document.change("tool.move", writePlacements(document.getData(), document.getLayout(), changeTable, viewport.readBounds), { mergeKey: "nudge:" + document.getSelection().join(",") });
	}

	//==============================================================================
	// 프레임.
	//==============================================================================
	#drawFrame(currentTime) {
		System.requestAnimationFrame((nextTime) => this.#drawFrame(nextTime));
		const deltaTime = System.Math.min(MAXIMUM_FRAME_SECONDS, System.Math.max(0, currentTime - this.#previousTime) / 1000);
		this.#previousTime = currentTime;
		if (this.#dirtySet.size > 0) {
			this.#refreshAll(false);
		}
		if (this.#document.getScene() === null) {
			return;
		}
		if (!this.#document.isFrozen() && this.#thumbnailMaker.drawNext()) {
			this.#dirtySet.add("files");
		}
		this.#collisionView.update();
		this.#walkMode.update(deltaTime);
		this.#viewport.draw(deltaTime);
		this.#animationBar.follow();
		if (currentTime - this.#statisticsTime > STATISTICS_MILLISECONDS && !this.#viewport.isBusy()) {
			this.#statisticsTime = currentTime;
			this.#showStatistics();
		}
	}

	#showStatistics() {
		const statistics = this.#viewport.readStatistics();
		if (statistics !== null) {
			const format = (value) => System.Math.round(value).toLocaleString("en");
			this.#statisticsElement.replaceChildren(...[["statObjects", statistics.objectCount], ["statTriangles", statistics.triangleCount], ["statDraws", statistics.drawCallCount], ["statFrames", statistics.framesPerSecond]].map(([textName, value]) => createElement("span", "statistic", { "data-name": textName }, [createElement("span", "", { text: readViewerText(textName) }), createElement("b", "", { text: format(value) })])));
		}
	}

	//==============================================================================
	// 바뀐 것에 칸 맞추기. (한 프레임에 한 번만)
	//==============================================================================
	#refreshAll(isForced) {
		const dirtySet = this.#dirtySet;
		this.#dirtySet = new System.Set();
		if (this.#document.getScene() === null) {
			this.#toolbar.refresh();
			return;
		}
		const isOpened = dirtySet.has("open");
		if (isOpened) {
			this.#walkMode.stop();
			if (this.#lightBake !== null) {
				this.#lightBake.cancel();
			}
		}
		if (["open", "data", "model", "files"].some((reason) => dirtySet.has(reason))) {
			this.#collisionView.markChanged();
			this.#walkMode.synchronize();
		}
		if (this.#isStarting && dirtySet.has("data") && !isOpened) {
			this.#leaveStart(); // 예시 장면을 고치기 시작했다.
		}
		if (isOpened) {
			this.#useOpenedScene();
		}
		const filtered = SceneEdits.filterSelection(this.#document.getData(), this.#document.getLayout(), this.#document.getSelection());
		if (filtered.length !== this.#document.getSelection().length) {
			this.#document.setSelection(filtered);
		}
		const heldName = { terrain: () => this.#viewport.getTool("terrain").getTerrainName(), foliage: () => this.#viewport.getTool("foliage").getFoliageName() }[this.#viewport.getToolName()];
		if (heldName !== undefined && heldName() === null && !this.#viewport.isBusy()) {
			this.#viewport.setTool(this.#previousToolName); // 고르던 지형이나 폴리지를 놓았다.
		}
		const cameraName = this.#viewport.getCamera().getCameraName();
		if (cameraName !== null && !readList(this.#document.getData(), "cameras").some((camera) => camera.name === cameraName) && this.#isEditing) {
			this.#viewport.getCamera().setCameraName(null);
		}
		if (this.#isEditing) {
			this.#hierarchyPanel.refresh(isForced || isOpened || dirtySet.has("files"));
			this.#inspectorPanel.refresh(isForced || isOpened || dirtySet.has("model"));
			this.#assetPanel.refresh();
		}
		this.#animationBar.refresh();
		this.#toolbar.refresh();
		if (isForced || isOpened || dirtySet.has("model") || dirtySet.has("data")) {
			this.#showCredits();
		}
		const missingCount = this.#document.getMissingFileList().length;
		this.#missingButton.hidden = missingCount === 0;
		this.#missingButton.lastChild.textContent = readViewerText("missingCount", [missingCount]);
		if (this.#isEditing) {
			this.#hierarchyPanel.revealSelection();
		}
	}

	//==============================================================================
	// 씬이 쓰는 모델의 저작자. (모델 파일에 적힌 것)
	//==============================================================================
	#showCredits() {
		const creditList = System.Array.from(this.#document.readFileTable()).filter(([path, kind]) => kind === "model" && this.#document.getFileBytes(path) !== null).map(([path]) => [readFileName(path), readModelCredit(this.#document.getFileBytes(path))]).filter(([, credit]) => credit !== "");
		const text = creditList.map(([name, credit]) => `${name}: ${credit}`).join("  ");
		this.#creditElement.textContent = text;
		this.#creditElement.title = text;
	}

	#useOpenedScene() {
		const camera = this.#viewport.getCamera();
		this.#repeat = null;
		this.#viewport.setEditing(this.#isEditing && !this.#isStarting); // 시작 화면 뒤에는 격자와 표시 없이 그림만.
		this.#useModeCamera();
		if (this.#isEditing || this.#isStarting) {
			const view = this.#readOpeningView();
			camera.setCameraName(null);
			camera.setFreeView(this.#isStarting ? { ...view, distance: view.distance * START_VIEW_SCALE, target: [view.target[0], view.target[1] - view.distance * START_VIEW_DROP, view.target[2]] } : view);
		}
	}

	//==============================================================================
	// 열었을 때 볼 자리. (활성 카메라의 자리에서 잇는다)
	//==============================================================================
	#readOpeningView() {
		const data = this.#document.getData();
		const camera = readList(data, "cameras").find((entry) => entry.name === this.#readActiveCameraName());
		const view = readCameraView(camera !== undefined ? camera : { eyePosition: [5, 3.6, 7], targetPosition: [0, 0.5, 0] }, this.#document.getLayout(), this.#viewport.readBounds);
		const offset = subtractVector(view.eye, view.target);
		const distance = System.Math.max(System.Math.hypot(...offset), 0.001);
		return {
			target: view.target, distance: distance, azimuth: System.Math.atan2(offset[0], offset[2]), elevation: System.Math.asin(clampValue(offset[1] / distance, -1, 1)), isOrthographic: camera !== undefined && camera.isOrthographic === true,
			orthographicHeight: camera !== undefined && camera.orthographicHeight !== undefined ? camera.orthographicHeight : distance, fieldOfView: camera !== undefined && camera.fieldOfView !== undefined ? camera.fieldOfView : 0.8,
		};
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
	async #readDroppedFile(directory, path, droppedFileTable = this.#droppedFileTable) {
		const joinedPath = new System.URL(path, "file:///" + directory).pathname.slice(1);
		let file = droppedFileTable.get(System.decodeURIComponent(joinedPath));
		if (file === undefined) {
			const fileName = readFileName(path);
			file = System.Array.from(droppedFileTable.entries()).filter(([droppedPath]) => readFileName(droppedPath) === fileName).map((entry) => entry[1])[0];
		}
		return file !== undefined ? new System.Uint8Array(await file.arrayBuffer()) : null;
	}

	//==============================================================================
	// 모델이 가리키는 파일 찾기. (끌어다 놓은 파일, 없으면 주소로 끼운 모델의 옆, 어디에도 없으면 null)
	//==============================================================================
	async #readLinkedFile(path) {
		const bytes = await this.#readDroppedFile("", path);
		if (bytes !== null || this.#modelFile === null || this.#modelFile.address === null) {
			return bytes;
		}
		try {
			return await this.#fetchBytes(composeFileAddress(path, this.#modelFile.address));
		}
		catch {
			return null;
		}
	}

	//==============================================================================
	// 도구에 든 씬이 쓰는 파일. (시작 틀의 지형과 그림은 도구에 들어 있다)
	//==============================================================================
	async #readBundledFile(path) {
		const bytes = readBundledSceneFile(path);
		return bytes !== null ? bytes : this.#readLinkedFile(path);
	}

	//==============================================================================
	// 도구에 든 씬 열기.
	//==============================================================================
	/**
	 * @param { string } name - "empty", "studio", "outdoor", "terrain", "toon", "realistic", "example".
	 */
	async openBuiltinScene(name) {
		await this.#openScene({ key: name, name: this.#isStarting ? readViewerText(BUILTIN_SCENE_TABLE[name].textName) : name, jsonText: BUILTIN_SCENE_TABLE[name].jsonText, readFile: (path) => this.#readBundledFile(path) });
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
			await this.#openScene({ key: address, name: readFileName(address).replace(SCENE_FILE_SUFFIX, ""), jsonText: jsonText, readFile: async (path) => {
				try {
					return await this.#fetchBytes(composeFileAddress(path, address));
				}
				catch (error) {
					// 이 씬에 놓은 모델의 텍스처는 씬의 주소에 없다.
					const bytes = await this.#readLinkedFile(path);
					if (bytes === null) {
						throw error;
					}
					return bytes;
				}
			} });
		}
		catch (error) {
			this.#reportError(error);
		}
	}

	//==============================================================================
	// 파일 열기. (씬, 모델, 환경 그림, 텍스처를 가려 연다, 씬의 텍스처는 씬이 찾을 때 준다)
	//==============================================================================
	/**
	 * @param { Map<string, File> } fileTable - 경로 → 파일.
	 * @param { Array<number> | null } [point] - 놓은 자리. (창의 점, 없으면 화면 가운데, 애셋 칸이면 씬 파일을 프리팹으로 들인다)
	 * @param { boolean } [isPrefabImport] - 씬 파일을 열지 않고 프리팹으로 들일지.
	 */
	async openFiles(fileTable, point = null, isPrefabImport = false) {
		const unreadablePathSet = await this.#findUnreadableModels(fileTable);
		const pathList = System.Array.from(fileTable.keys()).filter((path) => !unreadablePathSet.has(path));
		const jsonPathList = pathList.filter((path) => JSON_FILE_PATTERN.test(path));
		const scenePath = await this.#findScenePath(jsonPathList, fileTable, point, isPrefabImport);
		const modelPathList = pathList.filter((path) => MODEL_FILE_PATTERN.test(path));
		const environmentPath = pathList.find((path) => ENVIRONMENT_FILE_PATTERN.test(path));
		const texturePathList = pathList.filter((path) => TEXTURE_FILE_PATTERN.test(path));
		const readBytes = async (path) => new System.Uint8Array(await fileTable.get(path).arrayBuffer());
		if (scenePath !== undefined) {
			if (!await this.#confirmLeaving()) {
				return;
			}
			const directory = scenePath.slice(0, scenePath.lastIndexOf("/") + 1);
			const jsonText = await fileTable.get(scenePath).text();
			this.#leaveStart();
			const droppedFileTable = new System.Map(fileTable); // 앞 씬에 놓은 같은 이름의 파일로 채우지 않게, 함께 놓은 것만.
			if (!await this.#openScene({ key: scenePath, name: readFileName(scenePath).replace(SCENE_FILE_SUFFIX, "").replace(/\.json$/i, ""), jsonText: jsonText, readFile: (path) => this.#readDroppedFile(directory, path, droppedFileTable), isOnDisk: true }, droppedFileTable)) {
				return;
			}
			const usedNameSet = new System.Set(this.#readUsedPathList().map(readFileName));
			const unusedPathList = modelPathList.filter((path) => !usedNameSet.has(readFileName(path)));
			for (const path of jsonPathList.filter((entry) => entry !== scenePath && !usedNameSet.has(readFileName(entry)))) {
				const bytes = await readBytes(path);
				if (readPrefabBytes(bytes, readFileName(path)) !== null) {
					this.#document.addFile(readFileName(path), bytes);
				}
			}
			if (!this.#isEditing && unusedPathList.length > 0) {
				await this.openModel(readFileName(unusedPathList[0]), await readBytes(unusedPathList[0]));
			}
			else {
				for (const path of unusedPathList) {
					this.#document.addFile(readFileName(path), await readBytes(path));
				}
			}
			return;
		}
		for (const [path, file] of fileTable) {
			this.#droppedFileTable.set(path, file);
		}
		await this.#importPrefabFiles(jsonPathList, readBytes);
		// 씬이 찾던 파일이면 제자리에 넣는다.
		const restPathList = [];
		for (const path of [...modelPathList, ...(environmentPath !== undefined ? [environmentPath] : []), ...texturePathList, ...pathList.filter((entry) => ![...jsonPathList, ...modelPathList, environmentPath, ...texturePathList].includes(entry))]) {
			const missingPath = this.#document.getMissingFileList().find((entry) => readFileName(entry) === readFileName(path));
			if (missingPath !== undefined) {
				const bytes = await readBytes(path);
				this.#diskFileTable.set(missingPath, bytes);
				this.#document.setFile(missingPath, bytes);
			}
			else {
				restPathList.push(path);
			}
		}
		if (this.#isStarting && restPathList.some((path) => MODEL_FILE_PATTERN.test(path))) {
			// 예시 장면은 보여 주려고 둔 것이라, 놓은 모델은 새 씬에서 시작한다.
			await this.#createFromTemplate("studio", fileTable);
		}
		else if (this.#isStarting && restPathList.some((path) => TERRAIN_FILE_PATTERN.test(path))) {
			await this.#createFromTemplate("empty", fileTable);
		}
		// 모델이 찾던 그림이면 그 모델을 다시 읽는다.
		const usedTexturePathSet = new System.Set();
		for (const [modelPath, warningList] of this.#document.readModelWarnings()) {
			const foundPathList = restPathList.filter((path) => TEXTURE_FILE_PATTERN.test(path) && warningList.some((warning) => warning.nameList.concat(warning.pathList).some((name) => readFileName(name) === readFileName(path))));
			if (foundPathList.length > 0 && this.#document.getFileBytes(modelPath) !== null) {
				foundPathList.forEach((path) => usedTexturePathSet.add(path));
				this.#thumbnailTable.delete("model:" + modelPath);
				this.#document.reloadModel(modelPath);
				await this.#document.waitUntilIdle();
				this.#showReady();
			}
		}
		const hasModel = restPathList.some((path) => MODEL_FILE_PATTERN.test(path));
		const foliageName = hasModel && this.#isEditing && point !== null ? this.#findFoliageDrop(point[0], point[1]) : null;
		if (foliageName !== null) {
			const addedPathList = [];
			for (const path of restPathList.filter((entry) => MODEL_FILE_PATTERN.test(entry))) {
				addedPathList.push(this.#document.addFile(readFileName(path), await readBytes(path)));
			}
			await this.#addFoliageModels(foliageName, addedPathList);
			return;
		}
		for (const path of restPathList) {
			const name = readFileName(path);
			if (usedTexturePathSet.has(path) || (hasModel && this.#document.getLinkedFileList().some((entry) => readFileName(entry) === name))) {
				continue; // 모델이 쓰는 그림.
			}
			if (MODEL_FILE_PATTERN.test(path)) {
				if (this.#isEditing) {
					await this.#placeModelFile(name, await readBytes(path), point);
				}
				else {
					await this.openModel(name, await readBytes(path));
				}
			}
			else if (path === environmentPath) {
				const addedPath = this.#document.addFile(name, await readBytes(path));
				const environment = this.#document.getData().environment;
				this.#document.change("environment", { ...this.#document.getData(), environment: { ...(environment !== undefined && environment !== null ? environment : {}), file: addedPath, isSkyVisible: true } });
				await this.#document.waitUntilIdle();
			}
			else if (TEXTURE_FILE_PATTERN.test(path)) {
				const addedPath = this.#document.addFile(name, await readBytes(path));
				if (!hasModel) {
					this.#dropTexture(addedPath, point);
				}
			}
			else if (TERRAIN_FILE_PATTERN.test(path) && this.#isEditing) {
				await this.#placeTerrainFile(name, await readBytes(path));
			}
			else if (FOLIAGE_FILE_PATTERN.test(path) && this.#isEditing) {
				await this.#placeFoliageFile(name, await readBytes(path));
			}
			else {
				this.#toast(readViewerText("unknownFile", [name]), { isError: true });
			}
		}
	}

	//==============================================================================
	// 놓은 모델 가운데 읽지 못하는 꼴인 것. (까닭도 화면의 언어로 알린다)
	//==============================================================================
	async #findUnreadableModels(fileTable) {
		const unreadablePathSet = new System.Set();
		for (const [path, file] of fileTable) {
			if (!MODEL_FILE_PATTERN.test(path)) {
				continue;
			}
			try {
				readSceneModelFormat(new System.Uint8Array(await file.arrayBuffer()));
			}
			catch (error) {
				unreadablePathSet.add(path);
				this.#toast(readViewerText(error.code === "oldFbx" ? "modelOldFbx" : "modelUnknownFormat", [readFileName(path)]), { isError: true });
			}
		}
		return unreadablePathSet;
	}

	//==============================================================================
	// 놓은 씬 파일 가운데 열 것. (프리팹으로 들일 것뿐이면 undefined)
	// - 다른 파일이 프리팹으로 쓰는 것은 열 씬이 아니다. 하나만 놓았는데 지금 씬이 쓰는 프리팹이면 그 프리팹을 갈아 끼운다.
	//==============================================================================
	async #findScenePath(jsonPathList, fileTable, point, isPrefabImport) {
		const element = point !== null ? System.document.elementFromPoint(point[0], point[1]) : null;
		if (isPrefabImport || jsonPathList.length === 0 || (element !== null && element.closest(".assetPanel") !== null)) {
			return undefined;
		}
		if (jsonPathList.length === 1) {
			const isKnown = !this.#isStarting && this.#readPrefabPathList().some((path) => readFileName(path) === readFileName(jsonPathList[0]));
			return isKnown ? undefined : jsonPathList[0];
		}
		const usedNameSet = new System.Set();
		const viewedPathSet = new System.Set(); // 카메라나 빛이 있는 씬. (프리팹 파일에는 없다)
		for (const path of jsonPathList) {
			const data = readSceneData(await fileTable.get(path).text());
			readList(data, "objects").filter((object) => typeof object.prefab === "string").forEach((object) => usedNameSet.add(readFileName(object.prefab)));
			if (readList(data, "cameras").length > 0 || (data.light !== undefined && data.light !== null)) {
				viewedPathSet.add(path);
			}
		}
		const topPathList = jsonPathList.filter((path) => !usedNameSet.has(readFileName(path)));
		return [topPathList.find((path) => viewedPathSet.has(path)), ...topPathList, ...jsonPathList].find((path) => path !== undefined);
	}

	//==============================================================================
	// 씬 파일을 프리팹으로 들이기. (이름이 같은 프리팹이 있으면 갈아 끼운다)
	//==============================================================================
	async #importPrefabFiles(pathList, readBytes) {
		let shownPath = null;
		for (const path of pathList) {
			const name = readFileName(path);
			const bytes = await readBytes(path);
			if (readPrefabBytes(bytes, name) === null) {
				this.#toast(readViewerText("prefabUnreadable", [name]), { isError: true });
				continue;
			}
			const knownPath = this.#readPrefabPathList().find((entry) => readFileName(entry) === name);
			const usedPath = knownPath !== undefined ? knownPath : name;
			if (isPrefabLooped(readPrefabBytes(bytes, usedPath), this.#document.readPrefab)) {
				this.#toast(readViewerText("prefabLooped", [readPrefabName(name)]), { isError: true });
				continue;
			}
			this.#document.setFile(usedPath, bytes);
			this.#document.markFilesSaved([usedPath]); // 디스크에 있는 것이다.
			this.#toast(readViewerText(knownPath !== undefined ? "prefabUpdated" : "prefabImported", [readPrefabName(name)]));
			shownPath = usedPath;
		}
		if (shownPath !== null) {
			await this.#document.waitUntilIdle();
			this.#assetPanel.showPrefab(shownPath);
		}
	}

	//==============================================================================
	// 그림을 물체에 놓기. (그 물체의 재질의 바탕 그림으로)
	//==============================================================================
	#dropTexture(path, point) {
		const element = point !== null ? System.document.elementFromPoint(point[0], point[1]) : null;
		const layerElement = element !== null ? element.closest("[data-layer], .terrainLayers") : null;
		if (layerElement !== null) {
			const terrainName = this.#viewport.getTool("terrain").getTerrainName();
			if (terrainName !== null) {
				this.#dropLayerTexture(terrainName, layerElement.hasAttribute("data-layer") ? System.Number(layerElement.getAttribute("data-layer")) : null, path);
			}
			return;
		}
		const rect = this.#viewport.getElement().getBoundingClientRect();
		const id = point !== null ? this.#viewport.pickAt(point[0] - rect.left, point[1] - rect.top) : null;
		if (id !== null && id.startsWith("object:") && this.#document.getLayout().findObject(id.slice(7)).terrain !== undefined) {
			const isBrushed = this.#document.getSelection().includes(id);
			this.#document.setSelection([id]);
			this.#dropLayerTexture(id.slice(7), isBrushed ? this.#viewport.getTool("terrain").getSettings().layerIndex : 0, path);
			return;
		}
		const materialName = id !== null && id.startsWith("object:") ? this.#document.getLayout().findObject(id.slice(7)).material : undefined;
		if (materialName === undefined) {
			this.#toast(readViewerText("textureHint", [path]));
			return;
		}
		this.#document.change("baseColorTexture", writeValue(this.#document.getData(), ["materials", { name: materialName }, "baseColorTexture"], path), { selection: [id] });
	}

	//==============================================================================
	// 씬 열기. (다 읽은 뒤 바꾸고, 끼워 둔 모델을 이어 끼운다)
	//==============================================================================
	/**
	 * @param { object } source - { key, name, jsonText, readFile, isOnDisk (디스크의 파일에서 연 것인지) }.
	 * @param { Map<string, File> } [droppedFileTable] - 함께 놓은 파일.
	 * @param { boolean } [isSameScene] - 연 씬을 처음부터 다시 여는 것인지.
	 * @returns { Promise<boolean> } 이 씬으로 바뀌었는지.
	 */
	async #openScene(source, droppedFileTable = new System.Map(), isSameScene = false) {
		this.#showStatus(readViewerText("loading"));
		try {
			let jsonText = source.jsonText;
			let slotName = null;
			let addedPath = null;
			if (this.#modelFile !== null) {
				const data = readSceneText(jsonText);
				const slot = findSlot(data);
				if (slot === null || slot.model === undefined) {
					slotName = slot !== null ? slot.name : "model";
					addedPath = this.#modelFile.name;
					jsonText = writeSceneText(attachModel(data, addedPath));
				}
			}
			const modelFile = this.#modelFile;
			const openedFileTable = new System.Map(); // 연 때의 바이트. (처음 값으로 되돌릴 때 쓴다, 디스크의 파일은 저장하며 바뀐다)
			const readFile = async (path) => {
				if (path === addedPath) {
					return modelFile.bytes;
				}
				const bytes = await source.readFile(path);
				if (bytes === null && this.#isCapture) {
					throw new System.Error(path);
				}
				if (bytes !== null) {
					openedFileTable.set(path, bytes);
				}
				return bytes;
			};
			const originalReadFile = async (path) => openedFileTable.has(path) ? openedFileTable.get(path) : source.readFile(path);
			if (!await this.#document.open({ ...source, jsonText: jsonText, readFile: readFile, originalText: source.jsonText, originalReadFile: originalReadFile, openedFileTable: openedFileTable }, this.#isCapture, isSameScene)) {
				return false;
			}
			this.#droppedFileTable = droppedFileTable;
			this.#forgetSavePlace();
			this.#savedFolderList = [];
			this.#diskFileTable = new System.Map();
			if (BUILTIN_SCENE_TABLE[source.key] !== undefined) {
				this.#document.setBundledFiles(System.Array.from(this.#document.readFileTable().keys()).filter((path) => readBundledSceneFile(path) !== null));
			}
			if (slotName !== null) {
				this.#playFirstClip(slotName, true);
			}
			this.#showReady();
			if (this.#document.getMissingFileList().length > 0) {
				this.#toast(readViewerText("missingFiles", [this.#document.getMissingFileList().map(readFileName).slice(0, 3).join(", ")]), { action: { text: readViewerText("findFiles"), click: () => this.executeCommand("findMissingFiles") } });
			}
			if (this.#document.getUnreadSectionList().length > 0) {
				this.#toast(readViewerText("unreadSections", [this.#document.getUnreadSectionList().slice(0, 3).join(", ")]));
			}
			return true;
		}
		catch (error) {
			this.#reportError(error);
			return false;
		}
	}

	//==============================================================================
	// 다 읽었음 알리기. (모델이 가리키는 텍스처가 없는 것처럼 다 읽지 못한 것이 있으면 그 글까지)
	//==============================================================================
	#showReady() {
		if (this.#appElement === null) {
			return; // 고정한 화면에는 알릴 칸이 없다.
		}
		const warningTable = this.#document.readModelWarnings();
		this.#toastElement.querySelectorAll("[data-key=modelWarning]").forEach((element) => element.remove());
		if (warningTable.size === 0) {
			this.#showStatus(readViewerText("ready"));
			return;
		}
		this.#showStatus(`${readViewerText("readyWithWarnings")}: ${System.Array.from(warningTable.values()).flat().map(readModelWarningText).join(" ")}`, true);
		const [path, warningList] = System.Array.from(warningTable)[0];
		this.#toast(`${readViewerText("modelWarning", [readFileName(path), readModelWarningText(warningList[0])])} ${readViewerText("modelWarningHint")}`, { isError: true, key: "modelWarning" });
	}

	#playFirstClip(name, isOpening) {
		const clipNameList = this.#document.getScene().findObject(name).getAnimationNameList();
		if (clipNameList.length === 0 || this.#isCapture) {
			return;
		}
		const nextData = writeValue(this.#document.getData(), ["objects", { name: name }, "animation"], { clip: clipNameList[0] });
		if (isOpening) {
			this.#document.amend(nextData);
		}
		else {
			this.#document.change("replaceModel", nextData, { mergeKey: "replaceModel", isView: !this.#isEditing });
		}
	}

	//==============================================================================
	// 모델 끼우기. (보기에서, 빈 자리가 없는 씬이면 물체를 더한다)
	//==============================================================================
	/**
	 * @param { string } name - 파일 이름. (씬 파일에 이 이름으로 적는다)
	 * @param { Uint8Array } bytes - 파일의 바이트.
	 */
	async openModel(name, bytes) {
		this.#modelFile = { name: name, bytes: bytes, address: null };
		if (this.#document.getScene() === null) {
			return;
		}
		this.#showStatus(readViewerText("loading"));
		if (this.#findSlotName() === null) {
			this.#toast(readViewerText("noSlot"));
		}
		const path = this.#document.addFile(name, bytes);
		this.#modelFile = { name: path, bytes: bytes, address: null };
		this.#document.change("replaceModel", attachModel(this.#document.getData(), path), { mergeKey: "replaceModel", isView: true }); // 다른 씬에도 이어 끼우므로 저장하라고 묻지 않는다.
		await this.#document.waitUntilIdle();
		if (!this.#status.isError) {
			this.#playFirstClip(this.#findSlotName(), false);
			this.#showReady();
		}
	}

	#findSlotName() {
		const slot = findSlot(this.#document.getData());
		return slot !== null ? slot.name : null;
	}

	//==============================================================================
	// 모델을 새 물체로 놓기.
	//==============================================================================
	async #placeModelFile(name, bytes, point) {
		this.#showStatus(readViewerText("loading"));
		const path = this.#document.addFile(name, bytes);
		const scene = this.#document.getScene();
		try {
			const measured = await this.#measure("model:" + path);
			await this.#waitUntilReleased();
			if (scene !== this.#document.getScene()) {
				return; // 읽는 사이 다른 씬을 열었다.
			}
			const item = this.#createModelItem(path, measured);
			const position = this.#viewport.readDropPosition(point !== null ? point[0] : null, point !== null ? point[1] : null, item);
			const added = item.add(this.#document.getData(), position);
			this.#document.change("add", added.data, { selection: added.selection });
			await this.#document.waitUntilIdle();
			this.#showReady();
			this.#assetPanel.showModels();
			this.#tellScale(item, measured);
		}
		catch (error) {
			this.#reportError(error);
		}
	}

	#tellScale(item, measured) {
		if (item.scale !== undefined) {
			this.#toast(readViewerText("scaledModel", [roundValue(System.Math.max(...readBoundsSize(measured.bounds)), 2), item.scale[0]]));
		}
	}

	//==============================================================================
	// 모델과 프리팹의 치수와 그림. (한 번 재면 쓰는 파일이 바뀔 때까지 담아 둔다)
	//==============================================================================
	async #measure(id) {
		const { kind, key } = parseId(id);
		const object = kind === "model" ? replaceModelPath({}, key) : { [kind]: key };
		const source = System.Array.from(readWholeFileTable({ objects: [object] }, this.#document.readPrefab).keys(), (path) => this.#document.getFileBytes(path));
		const known = this.#thumbnailTable.get(id);
		if (known !== undefined && known.source.length === source.length && known.source.every((bytes, index) => bytes === source[index])) {
			return known.promise;
		}
		const entry = { source: source, url: null, promise: null };
		entry.promise = this.#thumbnailMaker.make(object, null, async (filePath) => {
			const heldBytes = this.#document.getFileBytes(filePath);
			return heldBytes !== null ? heldBytes : this.#readLinkedFile(filePath);
		}).then((result) => {
			System.Object.assign(entry, result);
			return entry;
		});
		this.#thumbnailTable.set(id, entry);
		return entry.promise;
	}

	//==============================================================================
	// 카드의 그림. (아직 없으면 맡기고 null)
	//==============================================================================
	#readThumbnail(id) {
		const { kind, key } = parseId(id);
		if (this.#document.getScene() === null || kind === "create") {
			return null;
		}
		if (kind === "model" || kind === "prefab") {
			if (this.#document.getFileBytes(key) === null || this.#document.hasMissingFile({ [kind]: key })) {
				return null;
			}
			this.#measure(id).catch(() => {});
			return this.#thumbnailTable.get(id).url;
		}
		const source = kind === "mesh" ? key : readValue(this.#document.getData(), ["materials", { name: key }]);
		const known = this.#thumbnailTable.get(id);
		if (known !== undefined && (known.source === source || known.isMaking || this.#document.isInteracting())) {
			return known.url;
		}
		const entry = { source: source, url: known !== undefined ? known.url : null, isMaking: true };
		this.#thumbnailTable.set(id, entry);
		const mesh = kind === "mesh" ? { type: key } : { type: "sphere" };
		this.#thumbnailMaker.make({ mesh: mesh }, kind === "mesh" ? null : source, (path) => this.#document.getFileBytes(path)).then((result) => {
			entry.url = result.url;
		}).catch(() => {}).finally(() => {
			entry.isMaking = false;
			this.#dirtySet.add("files");
		});
		return entry.url;
	}

	#readModelPathList() {
		return this.#readPathList("model", MODEL_FILE_PATTERN);
	}

	#readPrefabPathList() {
		return this.#readPathList("prefab", JSON_FILE_PATTERN);
	}

	#readPathList(usedKind, pattern) {
		const usedList = System.Array.from(this.#document.readFileTable()).filter(([, kind]) => kind === usedKind).map(([path]) => path);
		return System.Array.from(new System.Set([...usedList, ...this.#document.getFilePathList().filter((path) => pattern.test(path))]));
	}

	//==============================================================================
	// 새 지형. (크기와 해상도를 정하고, 놓은 뒤 바로 깎을 수 있게 붓을 쥔다)
	//==============================================================================
	async #chooseNewTerrain() {
		if (!this.#isEditing || this.#document.getScene() === null) {
			return;
		}
		const settings = await askTerrain((size) => this.#readTerrainObstacles(size).isAny);
		if (settings !== null) {
			await this.#addTerrain(TERRAIN_FILE_NAME, TerrainData.create({ resolution: settings.resolution, width: settings.width, depth: settings.depth, layerCount: 3 }), settings.isSceneFitted);
		}
	}

	//==============================================================================
	// 만든 지형의 크기, 해상도, 높이 범위 바꾸기.
	//==============================================================================
	async #resizeTerrain(name) {
		const document = this.#document;
		if (!this.#isEditing || document.readTerrainData(name) === null) {
			return;
		}
		const settings = await askTerrainResize(document.readTerrainData(name));
		const terrainData = document.readTerrainData(name); // 묻는 동안 다시 읽었을 수 있다.
		if (settings === null || terrainData === null) {
			return;
		}
		const isSame = settings.width === terrainData.getWidth() && settings.depth === terrainData.getDepth() && settings.resolution === terrainData.getResolution() && settings.heightScale === 1 && settings.heightOffset === 0;
		const resizedData = isSame ? null : terrainData.createResized(settings);
		if (resizedData !== null) {
			document.changeTerrainData("resizeTerrain", name, resizedData);
		}
	}

	async #placeTerrainFile(name, bytes) {
		const terrainData = TerrainData.createFromBytes(bytes);
		if (terrainData === null) {
			this.#toast(readViewerText("terrainUnreadable", [name]), { isError: true });
			return;
		}
		await this.#addTerrain(name, terrainData, false);
	}

	async #addTerrain(fileName, terrainData, isSceneFitted) {
		const document = this.#document;
		const { layers, fileList } = createFirstLayers((path, bytes) => document.makeFilePath(path, bytes));
		const layerCount = terrainData.getLayerCount();
		const layerList = System.Array.from({ length: layerCount }, (item, index) => index < layers.length ? layers[index] : { name: `layer${index + 1}` });
		const usedPathSet = new System.Set(layerList.flatMap((layer) => [layer.baseColorTexture, layer.normalTexture]));
		const filePath = document.makeNewFilePath(fileName);
		const size = System.Math.max(terrainData.getWidth(), terrainData.getDepth());
		const obstacles = this.#readTerrainObstacles(size);
		const position = [-terrainData.getWidth() / 2, 0, -terrainData.getDepth() / 2];
		const added = SceneEdits.addObjects(isSceneFitted ? this.#fitSceneToTerrain(document.getData(), size, obstacles) : document.getData(), [{ name: readFileName(filePath).replace(TERRAIN_FILE_PATTERN, ""), position: position, terrain: { file: filePath, layers: layerList }, collider: {} }]);
		document.change("add", added.data, { selection: added.selection, fileList: [{ path: filePath, bytes: terrainData.writeBytes() }, ...this.#filterNewFiles(fileList).filter((file) => usedPathSet.has(file.path))] });
		await document.waitUntilIdle();
		this.#changeBrush({ brush: "raise", radius: roundValue(size / 20, 1), levelHeight: null, layerIndex: 0 });
		this.#useTerrainTool();
		// 넓은 땅을 다 담으면 붓이 점처럼 작다. 가운데를 깎기 좋은 거리에서 내려다본다.
		const camera = this.#viewport.getCamera();
		const view = camera.readView();
		camera.moveTo({ ...view, target: addVector(position, [terrainData.getWidth() / 2, terrainData.readHeight(terrainData.getWidth() / 2, terrainData.getDepth() / 2), terrainData.getDepth() / 2]), distance: size * NEW_TERRAIN_VIEW_SCALE, orthographicHeight: size * NEW_TERRAIN_VIEW_SCALE, elevation: System.Math.max(view.elevation, NEW_TERRAIN_VIEW_ELEVATION) });
		if (!isSceneFitted && obstacles.isAny) {
			this.#toast(readViewerText("terrainHidden"), { action: { text: readViewerText("fitSceneToTerrain"), click: () => document.change("fitSceneToTerrain", this.#fitSceneToTerrain(document.getData(), size, this.#readTerrainObstacles(size))) } });
		}
		if (this.#isCompact()) {
			this.#closeDrawers();
		}
	}

	//==============================================================================
	// 이 씬이 이미 쓰는 파일은 뺀 것. (다시 넣으면 저장하지 않은 파일이 된다)
	// - 앞에 열었던 씬의 파일은 이름과 바이트가 같아도 남긴다. 이 씬의 폴더에는 아직 없어서 빼면 저장한 것에서 빠진다.
	//==============================================================================
	#filterNewFiles(fileList) {
		const usedTable = this.#document.readFileTable();
		return fileList.filter((file) => this.#document.getFileBytes(file.path) === null || !usedTable.has(file.path));
	}

	//==============================================================================
	// 새 지형을 가리는 것. (작은 장면의 바닥은 지형과 겹쳐 어른거리고, 가까운 포그는 지형을 덮는다)
	//==============================================================================
	#readTerrainObstacles(size) {
		const data = this.#document.getData();
		const floorNameList = readList(data, "objects").filter((object) => {
			if (object.mesh === undefined || !this.#document.getLayout().isShown(object.name)) {
				return false;
			}
			const bounds = this.#viewport.getPicker().getWorldBounds(object.name);
			return bounds !== null && System.Math.abs(bounds.maximum[1]) < 0.05 && System.Math.min(bounds.maximum[0] - bounds.minimum[0], bounds.maximum[2] - bounds.minimum[2]) > 5;
		}).map((object) => object.name);
		const hasNearFog = data.fog !== undefined && data.fog !== null && data.fog.endDistance !== undefined && data.fog.endDistance < size;
		return { floorNameList: floorNameList, hasNearFog: hasNearFog, isAny: floorNameList.length > 0 || hasNearFog };
	}

	#fitSceneToTerrain(data, size, obstacles) {
		const result = obstacles.floorNameList.length > 0 ? SceneEdits.setVisible(data, obstacles.floorNameList, false) : data;
		return obstacles.hasNearFog ? { ...result, fog: { ...result.fog, startDistance: roundValue(size, 1), endDistance: roundValue(size * 4, 1) } } : result;
	}

	//==============================================================================
	// 지형 붓 쥐기. (지형을 고르지 않았으면 씬의 지형을 고르고, 하나도 없으면 새로 만든다)
	//==============================================================================
	#useTerrainTool() {
		const document = this.#document;
		const viewport = this.#viewport;
		const tool = viewport.getTool("terrain");
		if (document.getScene() === null || !this.#isEditing) {
			return;
		}
		if (tool.getTerrainName() === null) {
			const foliageName = viewport.getTool("foliage").getFoliageName();
			const surfaceName = foliageName !== null ? document.getLayout().findObject(foliageName).foliage.surface : undefined;
			const terrainList = this.#readUsableObjects((object) => object.terrain !== undefined && document.readTerrainData(object.name) !== null);
			const surface = terrainList.find((object) => object.name === surfaceName); // 폴리지를 고치던 땅.
			const terrain = surface !== undefined ? surface : terrainList[0];
			if (terrain === undefined) {
				return this.#chooseNewTerrain();
			}
			document.setSelection(["object:" + terrain.name]);
		}
		this.#holdBrush("terrain");
	}

	#holdBrush(toolName) {
		if (!BRUSH_TOOL_LIST.includes(this.#viewport.getToolName())) {
			this.#previousToolName = this.#viewport.getToolName();
		}
		this.#viewport.setTool(toolName);
	}

	#changeBrush(values) {
		this.#viewport.getTool("terrain").setSettings(values);
		this.#dirtySet.add("state");
	}

	//==============================================================================
	// 붓의 단축키. (숫자는 붓의 갈래, [ ] 는 크기, - = 는 세기, 쉼표와 마침표는 가장자리 풀림)
	//==============================================================================
	#useBrushKey(keyboardEvent) {
		const { radius, strength, falloff } = this.#viewport.getTool("terrain").getSettings();
		const code = keyboardEvent.code;
		const brushIndex = code.startsWith("Digit") ? System.Number(code.slice(5)) - 1 : -1;
		const values = brushIndex >= 0 && brushIndex < TERRAIN_BRUSH_LIST.length ? { brush: TERRAIN_BRUSH_LIST[brushIndex] } : {
			BracketLeft: { radius: roundValue(radius / 1.15, 2) }, BracketRight: { radius: roundValue(radius * 1.15, 2) },
			Minus: { strength: roundValue(strength - 0.05, 2) }, Equal: { strength: roundValue(strength + 0.05, 2) },
			Comma: { falloff: roundValue(falloff - 0.1, 2) }, Period: { falloff: roundValue(falloff + 0.1, 2) },
		}[code];
		if (values === undefined) {
			return false;
		}
		keyboardEvent.preventDefault();
		this.#changeBrush(values);
		return true;
	}

	//==============================================================================
	// 지형의 레이어 더하기와 빼기. (같은 지형 파일을 쓰는 지형의 레이어를 함께)
	//==============================================================================
	#writeTerrainLayers(terrainName, convert) {
		const data = this.#document.getData();
		const file = this.#document.getLayout().findObject(terrainName).terrain.file;
		const terrainData = this.#document.readTerrainData(terrainName);
		return readList(data, "objects").filter((object) => object.terrain !== undefined && object.terrain.file === file).reduce((result, object) => writeValue(result, ["objects", { name: object.name }, "terrain", "layers"], convert(readLayerList(object, terrainData))), data);
	}

	#addTerrainLayer(terrainName, presetName, texturePath = null) {
		const document = this.#document;
		const terrainData = document.readTerrainData(terrainName);
		if (terrainData === null) {
			return;
		}
		const layerList = readLayerList(document.getLayout().findObject(terrainName), terrainData);
		if (layerList.length >= TERRAIN_LAYER_LIMIT) {
			this.#toast(readViewerText("tooManyLayers", [TERRAIN_LAYER_LIMIT]), { isError: true });
			return;
		}
		const made = texturePath === null ? createTerrainLayer(LAYER_PRESET_LIST.includes(presetName) ? presetName : "plain", layerList, (path, bytes) => document.makeFilePath(path, bytes)) : { layer: { name: makeLayerName(readFileName(texturePath).replace(/\.[^.]+$/, ""), layerList), [NORMAL_PICTURE_PATTERN.test(texturePath) ? "normalTexture" : "baseColorTexture"]: texturePath }, fileList: [] };
		document.changeTerrainLayers("addLayer", terrainName, (data) => data.setLayerCount(layerList.length + 1), this.#writeTerrainLayers(terrainName, (layers) => [...layers, made.layer]), { fileList: this.#filterNewFiles(made.fileList) });
		this.#changeBrush({ brush: "paint", layerIndex: layerList.length });
	}

	#removeTerrainLayer(terrainName, layerIndex) {
		const document = this.#document;
		const terrainData = document.readTerrainData(terrainName);
		const layerCount = terrainData !== null ? readLayerList(document.getLayout().findObject(terrainName), terrainData).length : 0;
		if (layerCount < 2 || layerIndex >= layerCount) {
			return;
		}
		document.changeTerrainLayers("removeLayer", terrainName, (data) => layerIndex < data.getLayerCount() && data.removeLayer(layerIndex), this.#writeTerrainLayers(terrainName, (layers) => layers.filter((layer, index) => index !== layerIndex)), { foliageChangeList: this.#readLayerFoliageChanges(terrainData, layerIndex) });
		this.#changeBrush({ layerIndex: System.Math.min(this.#viewport.getTool("terrain").getSettings().layerIndex, layerCount - 2) });
	}

	//==============================================================================
	// 뺀 레이어를 심는 조건으로 쓰던 폴리지. (뒤의 레이어는 번호가 하나씩 당겨지고, 뺀 것을 보던 종류는 조건을 뺀다)
	//==============================================================================
	#readLayerFoliageChanges(terrainData, layerIndex) {
		const document = this.#document;
		const changeTable = new System.Map();
		for (const { name, foliage } of readList(document.getData(), "objects")) {
			const foliageData = foliage !== undefined && typeof foliage.surface === "string" && document.readTerrainData(foliage.surface) === terrainData ? document.readFoliageData(name) : null;
			if (foliageData !== null && !changeTable.has(foliageData)) {
				const typeList = System.Array.from({ length: foliageData.getTypeCount() }, (item, index) => foliageData.getType(index));
				changeTable.set(foliageData, { name: name, stepList: typeList.flatMap((settings, typeIndex) => settings.layerIndex >= layerIndex ? [{ kind: "set", typeIndex: typeIndex, after: { ...settings, layerIndex: settings.layerIndex > layerIndex ? settings.layerIndex - 1 : -1 } }] : []) });
			}
		}
		return System.Array.from(changeTable.values()).filter(({ stepList }) => stepList.length > 0);
	}

	//==============================================================================
	// 그림을 레이어에 놓기. (layerIndex 가 null 이면 새 레이어, 이름이 노멀 그림 같으면 노멀 칸에)
	//==============================================================================
	#dropLayerTexture(terrainName, layerIndex, path) {
		const isNormal = NORMAL_PICTURE_PATTERN.test(path);
		if (layerIndex === null && !isNormal) {
			this.#addTerrainLayer(terrainName, "plain", path);
			return;
		}
		const usedIndex = layerIndex !== null ? layerIndex : this.#viewport.getTool("terrain").getSettings().layerIndex;
		const textureName = isNormal ? "normalTexture" : "baseColorTexture";
		this.#document.change(textureName, writeValue(this.#document.getData(), ["objects", { name: terrainName }, "terrain", "layers", usedIndex, textureName], path));
		this.#changeBrush({ layerIndex: usedIndex });
	}

	//==============================================================================
	// 레이어 목록에 보일 그림의 주소. (파일이 바뀔 때까지 담아 둔다, 없으면 null)
	//==============================================================================
	#readTerrainPicture(path) {
		const bytes = this.#document.getFileBytes(path);
		if (bytes === null) {
			return null;
		}
		const known = this.#thumbnailTable.get("texture:" + path);
		if (known !== undefined && known.source === bytes) {
			return known.url;
		}
		const url = System.URL.createObjectURL(new System.Blob([bytes]));
		this.#thumbnailTable.set("texture:" + path, { source: bytes, url: url });
		return url;
	}

	//==============================================================================
	// 폴리지 붓 쥐기. (고른 땅의 폴리지, 없으면 씬의 폴리지, 하나도 없으면 지형 위에 새로 만든다)
	//==============================================================================
	#useFoliageTool() {
		const document = this.#document;
		const tool = this.#viewport.getTool("foliage");
		if (document.getScene() === null || !this.#isEditing) {
			return;
		}
		if (tool.getFoliageName() === null) {
			const selectedNameList = document.getSelectedObjectNameList();
			const foliageList = this.#readUsableObjects((object) => object.foliage !== undefined);
			const known = foliageList.find((object) => selectedNameList.includes(object.foliage.surface));
			const isTerrainSelected = selectedNameList.some((name) => document.getLayout().findObject(name).terrain !== undefined);
			const foliage = known !== undefined || isTerrainSelected ? known : foliageList[0];
			if (foliage === undefined) {
				return this.#chooseNewFoliage();
			}
			document.setSelection(["object:" + foliage.name]);
		}
		this.#holdBrush("foliage");
	}

	//==============================================================================
	// 고칠 수 있는 물체들. (보이고 잠그지 않은 것)
	//==============================================================================
	#readUsableObjects(isUsed) {
		const layout = this.#document.getLayout();
		return readList(this.#document.getData(), "objects").filter((object) => isUsed(object) && layout.isShown(object.name) && !this.#isLocked("object:" + object.name));
	}

	#changeFoliageBrush(values) {
		this.#viewport.getTool("foliage").setSettings(values);
		this.#dirtySet.add("state");
	}

	//==============================================================================
	// 폴리지 붓의 단축키. (숫자는 붓의 갈래, [ ] 는 크기, - = 는 빽빽함, 쉼표와 마침표는 가장자리 풀림, 고르기에서 Delete 는 고른 것 지우기)
	//==============================================================================
	#useFoliageKey(keyboardEvent) {
		const tool = this.#viewport.getTool("foliage");
		const { brush, radius, strength, falloff } = tool.getSettings();
		const code = keyboardEvent.code;
		if (this.#viewport.isBusy()) {
			return false;
		}
		if (brush === "select" && ["Delete", "Backspace"].includes(code)) {
			keyboardEvent.preventDefault();
			tool.removePicked(); // 고른 것이 없을 때 폴리지를 통째로 지우지 않는다.
			return true;
		}
		if (code === "Escape" && tool.readPickedIdList().length > 0) {
			tool.clearPicked();
			return true;
		}
		const brushIndex = code.startsWith("Digit") ? System.Number(code.slice(5)) - 1 : -1;
		const values = brushIndex >= 0 && brushIndex < FOLIAGE_BRUSH_LIST.length ? { brush: FOLIAGE_BRUSH_LIST[brushIndex] } : {
			BracketLeft: { radius: roundValue(radius / 1.15, 2) }, BracketRight: { radius: roundValue(radius * 1.15, 2) },
			Minus: { strength: roundValue(strength - 0.05, 2) }, Equal: { strength: roundValue(strength + 0.05, 2) },
			Comma: { falloff: roundValue(falloff - 0.1, 2) }, Period: { falloff: roundValue(falloff + 0.1, 2) },
		}[code];
		if (values === undefined) {
			return false;
		}
		keyboardEvent.preventDefault();
		this.#changeFoliageBrush(values);
		return true;
	}

	//==============================================================================
	// 새 폴리지. (고른 물체나 지형 위에, 심을 땅이 없으면 지형부터 만든다)
	//==============================================================================
	async #chooseNewFoliage() {
		if (!this.#isEditing || this.#document.getScene() === null) {
			return;
		}
		if (this.#findNewSurface() === null) {
			await this.#chooseNewTerrain();
		}
		const surfaceName = this.#findNewSurface();
		if (surfaceName === null) {
			return; // 지형을 만들지 않았다.
		}
		const foliageData = FoliageData.create();
		const made = this.#makeFoliageTypes(FIRST_FOLIAGE_PRESET_LIST, []);
		made.typeList.forEach(({ settings }) => foliageData.addType(settings));
		await this.#addFoliage(FOLIAGE_FILE_NAME, foliageData, surfaceName, made.typeList.map(composeSceneType), made.data, made.fileList);
		this.#changeFoliageBrush({ brush: "plant", typeIndexList: [0, 1] });
	}

	//==============================================================================
	// 새 폴리지를 심을 땅. (고른 지형, 아니면 폴리지가 없는 지형, 아니면 고른 물체 하나, 아니면 첫 지형, 없으면 null)
	// - 방금 놓은 등불이나 상자를 고른 채로 더해도 그 위가 아니라 지형에 심는다.
	//==============================================================================
	#findNewSurface() {
		const selectedNameList = this.#document.getSelectedObjectNameList();
		const usableList = this.#readUsableObjects((object) => isShapedObject(object) && object.foliage === undefined);
		const selected = selectedNameList.length === 1 ? usableList.find((object) => object.name === selectedNameList[0]) : undefined;
		if (selected !== undefined && selected.terrain !== undefined) {
			return selected.name;
		}
		const terrainList = usableList.filter((object) => object.terrain !== undefined);
		const usedNameSet = new System.Set(readList(this.#document.getData(), "objects").filter((object) => object.foliage !== undefined).map((object) => object.foliage.surface));
		const surface = [...terrainList.filter((object) => !usedNameSet.has(object.name)), ...(selected !== undefined ? [selected] : []), ...terrainList][0];
		return surface !== undefined ? surface.name : null;
	}

	async #addFoliage(fileName, foliageData, surfaceName, types, data, fileList) {
		const document = this.#document;
		const filePath = document.makeNewFilePath(fileName);
		const added = SceneEdits.addObjects(data, [{ name: readFileName(filePath).replace(FOLIAGE_FILE_PATTERN, ""), parent: surfaceName, foliage: { file: filePath, surface: surfaceName, wind: { ...FOLIAGE_WIND }, types: types } }]);
		document.change("createFoliage", added.data, { selection: added.selection, fileList: [{ path: filePath, bytes: foliageData.writeBytes() }, ...this.#filterNewFiles(fileList)] });
		await document.waitUntilIdle();
		this.#holdBrush("foliage");
		if (this.#isCompact()) {
			this.#closeDrawers();
		}
	}

	//==============================================================================
	// 끌어다 놓은 폴리지 파일. (종류에 적힌 모형이 씬에 있으면 그것으로 그린다)
	//==============================================================================
	async #placeFoliageFile(name, bytes) {
		const foliageData = FoliageData.createFromBytes(bytes);
		if (foliageData === null) {
			this.#toast(readViewerText("foliageUnreadable", [name]), { isError: true });
			return;
		}
		const surfaceName = this.#findNewSurface();
		if (surfaceName === null) {
			this.#toast(readViewerText("foliageNeedsGround"), { isError: true });
			return;
		}
		const modelPathList = this.#readModelPathList();
		const types = System.Array.from({ length: foliageData.getTypeCount() }, (item, typeIndex) => {
			const pathList = foliageData.getType(typeIndex).levels.map((level) => modelPathList.find((path) => level.source !== "" && (path === level.source || readFileName(path) === readFileName(level.source))));
			return { levels: pathList.length > 0 && pathList.every((path) => path !== undefined) ? pathList.map((path) => ({ model: path })) : [] };
		});
		await this.#addFoliage(name, foliageData, surfaceName, types, this.#document.getData(), []);
		if (types.some((type) => type.levels.length === 0)) {
			this.#toast(readViewerText("foliageTypesEmpty"), {});
		}
	}

	//==============================================================================
	// 내장 종류들 짓기. (쓰는 재질까지 더한 문서와 함께)
	//==============================================================================
	#makeFoliageTypes(presetNameList, usedNameList) {
		const document = this.#document;
		let data = document.getData();
		const makeMaterialName = (material) => {
			const { name: baseName, ...values } = material;
			const known = readList(data, "materials").find(({ name: knownName, ...knownValues }) => isSameSceneValue(knownValues, values));
			if (known !== undefined) {
				return known.name;
			}
			const name = new NameMaker(readList(data, "materials")).make(baseName);
			data = { ...data, materials: [...readList(data, "materials"), { ...material, name: name }] };
			return name;
		};
		const typeList = [];
		const fileTable = new System.Map();
		for (const presetName of presetNameList) {
			const type = createFoliageType(presetName, [...usedNameList, ...typeList.map(({ settings }) => settings.name)], (path, bytes) => document.makeFilePath(path, bytes), makeMaterialName);
			type.fileList.forEach((file) => fileTable.set(file.path, file));
			typeList.push(type);
		}
		return { typeList: typeList, fileList: System.Array.from(fileTable.values()), data: data };
	}

	//==============================================================================
	// 종류 더하기. (자료의 심는 값과 씬의 그릴 것을 함께, 같은 파일을 쓰는 폴리지에도)
	//==============================================================================
	#addFoliageTypes(name, typeList, data, fileList) {
		const document = this.#document;
		const foliageData = document.readFoliageData(name);
		const known = readTypeList(document.getLayout().findObject(name), foliageData);
		if (known.length + typeList.length > FOLIAGE_TYPE_LIMIT) {
			this.#toast(readViewerText("tooManyFoliageTypes", [FOLIAGE_TYPE_LIMIT]), { isError: true });
			return;
		}
		// 씬에만 적힌 종류가 있으면 자료에도 자리를 맞춘다.
		const paddingList = System.Array.from({ length: known.length - foliageData.getTypeCount() }, () => ({}));
		const stepList = [...paddingList, ...typeList.map(({ settings }) => settings)].map((settings, index) => ({ kind: "insert", typeIndex: foliageData.getTypeCount() + index, settings: settings }));
		const addedList = typeList.map(composeSceneType);
		document.changeFoliage("addFoliageType", name, stepList, this.#writeFoliageTypes(data, name, (types) => [...known.map(({ levels }, index) => ({ ...types[index], levels: levels })), ...addedList]), { fileList: this.#filterNewFiles(fileList) });
		const { brush } = this.#viewport.getTool("foliage").getSettings();
		this.#changeFoliageBrush({ brush: brush === "single" ? "single" : "plant", typeIndexList: typeList.map((type, index) => known.length + index) });
	}

	#writeFoliageTypes(data, name, convert) {
		const { file } = this.#document.getLayout().findObject(name).foliage;
		return readList(data, "objects").filter((object) => object.foliage !== undefined && object.foliage.file === file).reduce((result, object) => writeValue(result, ["objects", { name: object.name }, "foliage", "types"], convert(readList(object.foliage, "types"))), data);
	}

	#readFoliageTypeNames(name) {
		return readTypeList(this.#document.getLayout().findObject(name), this.#document.readFoliageData(name)).map(({ settings }) => settings !== null ? settings.name : "");
	}

	#addFoliagePreset(name, presetName) {
		if (this.#document.readFoliageData(name) === null || !FOLIAGE_PRESET_LIST.includes(presetName)) {
			return;
		}
		const made = this.#makeFoliageTypes([presetName], this.#readFoliageTypeNames(name));
		this.#addFoliageTypes(name, made.typeList, made.data, made.fileList);
	}

	//==============================================================================
	// 모형 파일로 종류 더하기. (이름 끝이 LOD0, LOD1 처럼 이어지는 것은 한 종류의 단계로)
	//==============================================================================
	async #addFoliageModels(name, pathList) {
		const groupTable = new System.Map();
		for (const path of pathList) {
			const stem = path.replace(/\.[^.]+$/, "");
			const matched = LEVEL_NAME_PATTERN.exec(stem);
			const key = matched !== null ? stem.slice(0, matched.index) : stem;
			groupTable.set(key, [...(groupTable.has(key) ? groupTable.get(key) : []), { path: path, order: matched !== null ? System.Number(matched[1]) : 0 }]);
		}
		try {
			const typeList = [];
			for (const group of groupTable.values()) {
				const levelPathList = group.sort((first, second) => first.order - second.order).map(({ path }) => path);
				const measured = await this.#measure("model:" + levelPathList[0]);
				if (measured.bounds === null) {
					continue;
				}
				const item = this.#createModelItem(levelPathList[0], measured);
				typeList.push(createModelFoliageType(levelPathList, [...this.#readFoliageTypeNames(name), ...typeList.map(({ settings }) => settings.name)], System.Math.max(...readBoundsSize(measured.bounds)), item.scale !== undefined ? item.scale[0] : 1));
				this.#tellScale(item, measured);
			}
			await this.#waitUntilReleased();
			if (typeList.length > 0 && this.#document.getLayout().findObject(name) !== null && this.#document.readFoliageData(name) !== null) {
				this.#addFoliageTypes(name, typeList, this.#document.getData(), []);
			}
		}
		catch (error) {
			this.#reportError(error);
		}
	}

	async #importFoliageModels(name) {
		const pathList = [];
		for (const { file } of await chooseFiles({ extensions: MODEL_EXTENSION_LIST, isMultiple: true })) {
			pathList.push(this.#document.addFile(file.name, new System.Uint8Array(await file.arrayBuffer())));
		}
		if (pathList.length > 0) {
			await this.#addFoliageModels(name, pathList);
		}
	}

	#findFoliageDrop(clientX, clientY) {
		const element = System.document.elementFromPoint(clientX, clientY);
		const isOnTypes = element !== null && element.closest(".foliageTypes") !== null;
		return isOnTypes ? this.#viewport.getTool("foliage").getFoliageName() : null;
	}

	//==============================================================================
	// 종류의 카드가 보이는 네모와 그 폴리지의 이름. (보이지 않으면 null)
	//==============================================================================
	#readFoliageDrop() {
		const element = System.document.querySelector(".foliageTypes");
		const name = this.#viewport.getTool("foliage").getFoliageName();
		if (element === null || name === null) {
			return null;
		}
		const rect = element.getBoundingClientRect();
		const panelRect = this.#inspectorPanel.getElement().getBoundingClientRect();
		return { name: name, left: System.Math.max(rect.left, panelRect.left), right: System.Math.min(rect.right, panelRect.right), top: System.Math.max(rect.top, panelRect.top), bottom: System.Math.min(rect.bottom, panelRect.bottom) };
	}

	//==============================================================================
	// 종류 빼기. (심은 것까지 함께, 뒤의 종류는 번호가 하나씩 당겨진다)
	//==============================================================================
	#removeFoliageType(name, typeIndex) {
		const foliageData = this.#document.readFoliageData(name);
		if (foliageData === null) {
			return;
		}
		this.#viewport.getTool("foliage").clearPicked();
		this.#document.changeFoliage("removeFoliageType", name, typeIndex < foliageData.getTypeCount() ? [{ kind: "remove", typeIndex: typeIndex }] : [], this.#writeFoliageTypes(this.#document.getData(), name, (types) => types.filter((type, index) => index !== typeIndex)));
		this.#changeFoliageBrush({ typeIndexList: [System.Math.max(0, System.Math.min(typeIndex, foliageData.getTypeCount() - 1))] });
	}

	//==============================================================================
	// 종류의 단계 더하고 빼기. ({ level (씬의 그릴 것), distance (자료의 끝 거리) } 의 목록을 바꾼다)
	//==============================================================================
	#changeFoliageLevels(label, name, typeIndex, convert) {
		const foliageData = this.#document.readFoliageData(name);
		const { settings, levels } = readTypeList(this.#document.getLayout().findObject(name), foliageData)[typeIndex];
		if (settings === null) {
			return;
		}
		const nextList = convert(levels.map((level, index) => ({ level: level, distance: settings.levels[index] !== undefined ? settings.levels[index].endDistance : 100 })));
		const after = { ...settings, levels: nextList.map(({ level, distance }) => ({ source: level.model !== undefined ? level.model : "", endDistance: distance })) };
		this.#document.changeFoliage(label, name, [{ kind: "set", typeIndex: typeIndex, after: after }], this.#writeFoliageTypes(this.#document.getData(), name, (types) => types.map((type, index) => index === typeIndex ? { ...type, levels: nextList.map(({ level }) => level) } : type)));
	}

	//==============================================================================
	// 고른 종류를 땅 전체에 심기와 모두 지우기.
	//==============================================================================
	#fillFoliage(name) {
		const document = this.#document;
		const tool = this.#viewport.getTool("foliage");
		const sceneObject = document.getScene().findObject(name);
		const surface = sceneObject.createFoliageSurface();
		const bounds = this.#viewport.getPicker().getWorldBounds(document.getLayout().findObject(name).foliage.surface);
		if (surface === null || bounds === null) {
			this.#toast(readViewerText("foliageNeedsGround"), { isError: true });
			return;
		}
		const data = document.beginFoliageStroke(name, "fillFoliage");
		if (data === null) {
			return;
		}
		const origin = sceneObject.getWorldMatrix().getElements();
		const [width, depth] = [bounds.maximum[0] - bounds.minimum[0], bounds.maximum[2] - bounds.minimum[2]];
		const radius = System.Math.hypot(width, depth) / 2;
		let isLimited = false;
		for (const typeIndex of tool.readTypeIndexList(data)) {
			const { density } = data.getType(typeIndex);
			const wantedCount = density * System.Math.PI * radius * radius * tool.getSettings().strength;
			isLimited = isLimited || wantedCount > FOLIAGE_FILL_LIMIT;
			const strength = tool.getSettings().strength * System.Math.min(1, FOLIAGE_FILL_LIMIT / System.Math.max(wantedCount, 1));
			document.updateFoliageStroke(data.scatter(typeIndex, { x: bounds.minimum[0] + width / 2 - origin[12], z: bounds.minimum[2] + depth / 2 - origin[14], radius: radius, strength: strength, falloff: 0, seed: typeIndex * 7919 + data.getInstanceCount() }, surface));
		}
		document.endFoliageStroke();
		if (isLimited) {
			this.#toast(readViewerText("foliageFillLimited"), {});
		}
	}

	#clearFoliage(name) {
		const data = this.#document.beginFoliageStroke(name, "clearFoliage");
		if (data !== null) {
			const idList = this.#viewport.getTool("foliage").readTypeIndexList(data).flatMap((typeIndex) => data.readTypeCells(typeIndex).flatMap((cell) => System.Array.from(cell.ids)));
			this.#document.updateFoliageStroke(data.removeInstances(idList));
			this.#document.endFoliageStroke();
		}
	}

	//==============================================================================
	// 고른 물체의 아래와 속에 든 것 지우기. (딸린 물체까지, 보이고 잠그지 않은 폴리지 모두에서, 그 물체에 심은 것은 남긴다)
	//==============================================================================
	async #clearFoliageUnder() {
		const document = this.#document;
		const nameList = document.getSelectedObjectNameList();
		if (!this.#isEditing || nameList.length === 0) {
			return;
		}
		const layout = document.getLayout();
		const branchNameSet = new System.Set(nameList.flatMap((name) => layout.readBranchNameList(name)));
		const foliageList = this.#readUsableObjects((object) => object.foliage !== undefined && document.readFoliageData(object.name) !== null && !branchNameSet.has(object.name) && !branchNameSet.has(object.foliage.surface)).filter((object, index, list) => list.findIndex((other) => document.readFoliageData(other.name) === document.readFoliageData(object.name)) === index);
		const readIdTable = (options) => {
			const scene = document.getScene();
			const targetList = System.Array.from(branchNameSet, (name) => scene.findObject(name)).filter((sceneObject) => sceneObject !== null);
			return foliageList.filter((object) => scene.findObject(object.name) !== null).map((object) => ({ name: object.name, ids: System.Array.from(new System.Set(targetList.flatMap((target) => scene.findObject(object.name).findFoliageUnder(target, options)))) }));
		};
		const readCount = (options) => readIdTable(options).reduce((count, { ids }) => count + ids.length, 0);
		const options = await askClearFoliage(this.#clearSettings, readCount);
		if (options === null) {
			return;
		}
		this.#clearSettings = options;
		const foliageChangeList = readIdTable(options).map(({ name, ids }) => ({ name: name, stepList: [{ kind: "instances", change: document.readFoliageData(name).removeInstances(ids) }] }));
		this.#viewport.getTool("foliage").clearPicked();
		document.change("clearFoliageUnder", document.getData(), { foliageChangeList: foliageChangeList });
	}

	//==============================================================================
	// 종류의 심는 조건에 맞지 않게 된 것 지우기.
	//==============================================================================
	#clearUnfitFoliage(name) {
		const document = this.#document;
		const foliageData = document.readFoliageData(name);
		const surface = foliageData !== null ? document.getScene().findObject(name).createFoliageSurface() : null;
		if (surface === null) {
			return;
		}
		const change = foliageData.removeInstances(foliageData.findUnfitInstances(surface));
		if (change === null) {
			// 길을 칠한 뒤에 눌렀는데 레이어를 가리는 종류가 없으면 그 까닭을 알린다.
			const isTerrain = document.getLayout().findObject(document.getLayout().findObject(name).foliage.surface)?.terrain !== undefined;
			const isLayerFree = isTerrain && System.Array.from({ length: foliageData.getTypeCount() }, (value, typeIndex) => foliageData.getType(typeIndex)).every((type) => type.layerIndex < 0);
			this.#toast(readViewerText(isLayerFree ? "foliageFitsAnyLayer" : "foliageFits"));
			return;
		}
		this.#viewport.getTool("foliage").clearPicked();
		document.changeFoliage("clearUnfitFoliage", name, [{ kind: "instances", change: change }]);
		this.#showStatus(readViewerText("foliageRemoved", [change.removed.ids.length.toLocaleString("en")]));
	}

	//==============================================================================
	// 심은 것을 땅에 다시 붙이기. (땅이 된 물체를 옮기거나 다른 땅으로 바꾼 뒤)
	//==============================================================================
	#snapFoliage(name) {
		const sceneObject = this.#document.getScene().findObject(name);
		if (this.#document.readFoliageData(name) === null) {
			return;
		}
		const change = sceneObject.snapFoliage();
		if (change === null) {
			this.#showStatus(readViewerText("foliageSnapped"));
			return;
		}
		this.#document.changeFoliage("snapFoliage", name, [{ kind: "instances", change: change }]);
	}

	//==============================================================================
	// 종류 카드의 그림. (모형이면 모형의 카드 그림, 내장 메시면 하나를 심은 그림, 아직 없으면 맡기고 null)
	//==============================================================================
	#readFoliagePicture(level) {
		if (level === undefined) {
			return null;
		}
		if (level.model !== undefined) {
			return this.#readThumbnail("model:" + level.model);
		}
		const id = "foliage:" + System.JSON.stringify(level);
		const found = readList(this.#document.getData(), "materials").find((material) => material.name === level.material);
		const source = found !== undefined ? found : null;
		const known = this.#thumbnailTable.get(id);
		if (known !== undefined && (known.source === source || known.isMaking)) {
			return known.url;
		}
		if (this.#document.isInteracting()) {
			return null;
		}
		const entry = { source: source, url: known !== undefined ? known.url : null, isMaking: true };
		this.#thumbnailTable.set(id, entry);
		this.#thumbnailMaker.makeFoliage(level.mesh, source, (path) => this.#document.getFileBytes(path)).then((result) => {
			entry.url = result.url;
		}).catch(() => {}).finally(() => {
			entry.isMaking = false;
			this.#dirtySet.add("files");
		});
		return entry.url;
	}

	//==============================================================================
	// 놓을 것. (번호표 → 상자, 크기, 더하는 일)
	//==============================================================================
	#createItem(id) {
		const { kind, key } = parseId(id);
		if (kind === "mesh") {
			return { bounds: this.#viewport.getPicker().readMeshGeometry({ type: key }).bounds, add: (data, position) => SceneEdits.addMesh(data, key, key, roundVector(position, 4)) };
		}
		if (kind === "model") {
			const measured = this.#thumbnailTable.get(id);
			return measured !== undefined && measured.bounds !== undefined && measured.bounds !== null ? this.#createModelItem(key, measured) : null;
		}
		if (kind === "prefab") {
			const measured = this.#thumbnailTable.get(id);
			return measured !== undefined && measured.bounds !== undefined ? { bounds: measured.bounds, add: (data, position) => SceneEdits.addObjects(data, [writeTransform({ name: readPrefabName(key), prefab: key }, { position: position })]) } : null;
		}
		switch (key) {
			case "pointLight":
			case "spotLight": {
				if (SceneEdits.countLights(this.#document.getData()) >= SceneEdits.POINT_LIGHT_LIMIT) {
					this.#toast(readViewerText("tooManyLights", [SceneEdits.POINT_LIGHT_LIMIT]), { isError: true });
					return null;
				}
				return { bounds: RAISED_BOUNDS, add: (data, position) => SceneEdits.addLight(data, key === "spotLight", readViewerText(`${key}NewName`), position) };
			}
			case "probe": {
				return { bounds: RAISED_BOUNDS, add: (data, position) => SceneEdits.addProbe(data, readViewerText("probeNewName"), position) };
			}
			case "colliderBox": {
				return { bounds: RAISED_BOUNDS, add: (data, position) => SceneEdits.addObjects(data, [writeTransform({ name: readViewerText("colliderBox"), collider: { type: "box", size: [2, 2, 2] } }, { position: position })]) };
			}
			case "navigationVolume": {
				return { bounds: RAISED_BOUNDS, add: (data, position) => SceneEdits.addObjects(data, [writeTransform({ name: readViewerText("navigationVolume"), navigationVolume: { size: [4, 2, 4], area: 0 } }, { position: position })]) };
			}
			case "camera": {
				return { bounds: RAISED_BOUNDS, add: (data, position) => SceneEdits.addCamera(data, { name: readViewerText("cameraNewName"), fieldOfView: 0.8, eyePosition: roundVector(position, 4), targetPosition: roundVector(this.#readCameraTarget(position), 4) }) };
			}
			default: {
				return { bounds: null, add: (data, position) => SceneEdits.addObjects(data, [writeTransform({ name: readViewerText("emptyName") }, { position: position })]) };
			}
		}
	}

	//==============================================================================
	// 새로 놓은 카메라가 볼 곳. (지금 화면이 보는 쪽)
	//==============================================================================
	#readCameraTarget(position) {
		const { forward } = this.#viewport.getFrame();
		return addVector(position, [forward[0] * 4, 0, forward[2] * 4]);
	}

	#createModelItem(path, measured) {
		const name = readFileName(path).replace(/\.[^.]+$/, "");
		const size = System.Math.max(...readBoundsSize(measured.bounds));
		const isUnitStrange = size > MAXIMUM_NATURAL_SIZE || (size > 0 && size < MINIMUM_NATURAL_SIZE);
		const scale = isUnitStrange ? roundValue(System.Math.pow(10, -System.Math.round(System.Math.log10(size / 1.5))), 6) : 1;
		const object = { name: name, ...replaceModelPath({}, path) };
		if (measured.clipNameList.length > 0) {
			object.animation = { clip: measured.clipNameList[0] };
		}
		return { bounds: measured.bounds, scale: scale !== 1 ? [scale, scale, scale] : undefined, add: (data, position) => SceneEdits.addObjects(data, [writeTransform(object, scale !== 1 ? { position: position, scale: [scale, scale, scale] } : { position: position })]) };
	}

	//==============================================================================
	// 애셋을 누르기와 끌어다 놓기.
	//==============================================================================
	#clickAsset(id) {
		if (id.startsWith("material:")) {
			this.#document.setSelection([id]);
			return;
		}
		const { kind, key } = parseId(id);
		if ((kind === "model" || kind === "prefab") && this.#document.hasMissingFile({ [kind]: key })) {
			this.executeCommand("findMissingFiles");
			return;
		}
		if (id === "create:terrain" || id === "create:foliage") {
			this.executeCommand(id === "create:terrain" ? "createTerrain" : "createFoliage");
			return;
		}
		const item = this.#createItem(id);
		if (item === null) {
			return;
		}
		const added = item.add(this.#document.getData(), this.#viewport.readDropPosition(null, null, item));
		this.#document.change("add", added.data, { selection: added.selection });
		if (id.startsWith("model:")) {
			this.#tellScale(item, this.#thumbnailTable.get(id));
		}
		if (this.#isCompact()) {
			this.#closeDrawers();
		}
	}

	#dragAsset(id, clientX, clientY) {
		if (this.#assetDrag === null) {
			this.#assetDrag = { id: id, item: id.startsWith("material:") || id === "create:terrain" || id === "create:foliage" ? null : this.#createItem(id), isPlaced: false, isMaterial: id.startsWith("material:"), interruptCount: this.#document.getInterruptCount() };
			if (id.startsWith("model:")) {
				this.#assetDrag.foliageDrop = this.#readFoliageDrop(); // 화면 위를 지나는 동안에는 미리 놓은 물체가 골라져 종류의 카드가 사라진다.
			}
		}
		const drag = this.#assetDrag;
		if (drag.interruptCount !== this.#document.getInterruptCount()) {
			return; // 다른 고치기가 끝낸 끌기다. 미리 놓인 것은 그 자리에 남는다.
		}
		const foliageDrop = drag.foliageDrop !== undefined ? drag.foliageDrop : null;
		drag.foliageName = foliageDrop !== null && clientX >= foliageDrop.left && clientX <= foliageDrop.right && clientY >= foliageDrop.top && clientY <= foliageDrop.bottom ? foliageDrop.name : null;
		if (drag.item !== null) {
			drag.isPlaced = this.#viewport.movePlacement(clientX, clientY, drag.item);
		}
		else if (drag.isMaterial) {
			const rect = this.#viewport.getElement().getBoundingClientRect();
			const isInside = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
			const targetId = isInside ? this.#viewport.pickAt(clientX - rect.left, clientY - rect.top) : null;
			const startData = this.#document.beginInteraction("assignMaterial");
			this.#document.preview(targetId !== null && targetId.startsWith("object:") ? SceneEdits.assignMaterial(startData, [targetId.slice(7)], id.slice(9)) : startData);
		}
	}

	#dropAsset(id) {
		const drag = this.#assetDrag;
		this.#assetDrag = null;
		if (drag === null) {
			return;
		}
		if (drag.isMaterial) {
			this.#document.commitInteraction("assignMaterial");
		}
		else if (id === "create:terrain" || id === "create:foliage") {
			this.executeCommand(id === "create:terrain" ? "createTerrain" : "createFoliage"); // 지형은 크기부터 정하고, 폴리지는 땅에 딸린다.
		}
		else if (drag.foliageName !== null) {
			this.#addFoliageModels(drag.foliageName, [id.slice(6)]);
		}
		else if (drag.isPlaced) {
			this.#viewport.finishPlacement("add");
			if (id.startsWith("model:")) {
				this.#tellScale(drag.item, this.#thumbnailTable.get(id));
			}
		}
	}

	#cancelAssetDrag() {
		const drag = this.#assetDrag;
		this.#assetDrag = null;
		if (drag !== null && drag.isMaterial) {
			this.#document.cancelInteraction();
		}
		else if (drag !== null) {
			this.#viewport.cancelPlacement();
		}
	}

	//==============================================================================
	// 저장하지 않은 고치기가 있으면 묻기. (그만두면 false)
	//==============================================================================
	async #confirmLeaving(textName = "unsavedText") {
		while (this.#document.isDirty()) { // 저장하는 사이 또 고쳤으면 다시 묻는다.
			const answer = await askUnsaved(this.readSceneName(), textName);
			if (answer !== "save") {
				return answer === "discard";
			}
			if (!await this.#queueSave(() => this.#save(false, true))) {
				return false;
			}
		}
		return true;
	}

	//==============================================================================
	// 새로 만들기.
	//==============================================================================
	async #chooseNewScene() {
		const id = await chooseTemplate(this.#readTemplateList());
		if (id !== null) {
			await this.#createFromTemplate(id);
		}
	}

	async #createFromTemplate(id, fileTable = new System.Map()) {
		if (!await this.#confirmLeaving()) {
			return;
		}
		this.#modelFile = null;
		this.#isEditing = true;
		this.#leaveStart();
		const data = readSceneText(BUILTIN_SCENE_TABLE[id].jsonText);
		await this.#openScene({ key: id, name: readViewerText("untitled"), jsonText: writeSceneText(createTemplateData(data)), readFile: (path) => this.#readBundledFile(path) }, new System.Map(fileTable));
		this.#toolbarRebuild();
	}

	//==============================================================================
	// 처음 값으로. (저장한 자리는 잊는다, 이어 저장할 때 저장해 둔 것을 말없이 덮지 않게)
	//==============================================================================
	async #resetScene() {
		if (this.#document.getSource() === null || !await this.#confirmLeaving("unsavedResetText")) {
			return;
		}
		const source = this.#document.getSource();
		await this.#openScene({ key: source.key, name: source.name, jsonText: source.originalText, readFile: source.originalReadFile, isOnDisk: source.isOnDisk }, this.#droppedFileTable, true);
	}

	//==============================================================================
	// 파일 고르는 창으로 열기.
	//==============================================================================
	async #openChosenFiles() {
		const chosenList = await chooseFiles({ extensions: [".json", ...MODEL_EXTENSION_LIST, ".terrain", ".foliage", ".navigation", ".hdr", ...TEXTURE_EXTENSION_LIST], isMultiple: true });
		if (chosenList.length === 0) {
			return;
		}
		const previousSource = this.#document.getSource();
		await this.openFiles(new System.Map(chosenList.map(({ file }) => [file.name, file])));
		const sceneFile = chosenList.find(({ file }) => file.name.toLowerCase().endsWith(".json"));
		if (sceneFile !== undefined && this.#document.getSource() !== previousSource) {
			this.#fileHandle = sceneFile.handle;
		}
	}

	async #importModels() {
		const chosenList = await chooseFiles({ extensions: [...MODEL_EXTENSION_LIST, ...TEXTURE_EXTENSION_LIST], isMultiple: true });
		if (chosenList.length > 0) {
			await this.openFiles(new System.Map(chosenList.map(({ file }) => [file.name, file])));
		}
	}

	async #importPrefabs() {
		const chosenList = await chooseFiles({ extensions: [".json", ...MODEL_EXTENSION_LIST, ...TEXTURE_EXTENSION_LIST], isMultiple: true });
		if (chosenList.length > 0) {
			await this.openFiles(new System.Map(chosenList.map(({ file }) => [file.name, file])), null, true);
		}
	}

	async #findMissingFiles() {
		const missingList = this.#document.getMissingFileList();
		const chosenList = await chooseFiles({ extensions: System.Array.from(new System.Set(missingList.map((path) => path.slice(path.lastIndexOf(".")).toLowerCase()))), isMultiple: true });
		if (chosenList.length > 0) {
			await this.openFiles(new System.Map(chosenList.map(({ file }) => [file.name, file])));
		}
	}

	async #replaceModel(objectName) {
		const [chosen] = await chooseFiles({ extensions: MODEL_EXTENSION_LIST, isMultiple: false });
		if (chosen !== undefined) {
			const path = this.#document.addFile(chosen.file.name, new System.Uint8Array(await chosen.file.arrayBuffer()));
			const objectPath = ["objects", { name: objectName }];
			const { animation, drawableMaterials, ...rest } = readValue(this.#document.getData(), objectPath);
			this.#document.change("replaceModel", writeValue(this.#document.getData(), objectPath, replaceModelPath(rest, path)), { mergeKey: "replaceModel" });
			await this.#document.waitUntilIdle();
			this.#playFirstClip(objectName, false);
		}
	}

	async #chooseAssetFile(kind, receive) {
		const [chosen] = await chooseFiles({ extensions: kind === "environment" ? [".hdr"] : (kind === "model" ? MODEL_EXTENSION_LIST : TEXTURE_EXTENSION_LIST), isMultiple: false });
		if (chosen !== undefined) {
			receive(this.#document.addFile(chosen.file.name, new System.Uint8Array(await chosen.file.arrayBuffer())));
		}
	}

	//==============================================================================
	// 저장. (열었거나 앞서 저장한 파일에 덮어쓴다, 그런 자리가 없으면 고르고, 못 하는 브라우저면 내려받는다)
	//==============================================================================
	/**
	 * @param { boolean } isNewPlace - 자리를 새로 고를지.
	 * @param { boolean } [isLeaving] - 저장한 뒤 이 씬을 닫는지. (따로 저장할 때가 다시 없으니, 지은 파일이 있으면 폴더에 함께 쓴다)
	 * @returns { Promise<boolean> } 저장했는지.
	 */
	async #save(isNewPlace, isLeaving = false) {
		if (this.#document.getScene() === null) {
			return false;
		}
		try {
			if (!canWriteFiles()) {
				this.downloadScene();
				return true;
			}
			// 지형과 폴리지는 붓질이 저마다의 파일에 담기므로 씬 파일 하나만 쓰면 남지 않는다. 폴더를 한 번 고르면 그 뒤로는 묻지 않고 함께 쓴다.
			if (!isNewPlace && typeof System.showDirectoryPicker === "function" && (this.#folderHandle !== null || this.#document.getMadeFileList().some((path) => TERRAIN_FILE_PATTERN.test(path) || FOLIAGE_FILE_PATTERN.test(path) || NAVIGATION_FILE_PATTERN.test(path)) || (isLeaving && this.#document.getUnsavedFileList().length > 0))) {
				return this.#saveFolder(this.#folderHandle);
			}
			const handle = isNewPlace || this.#fileHandle === null ? await chooseSaveHandle(this.readSceneName()) : this.#fileHandle;
			if (handle === null) {
				return false;
			}
			const mark = this.#document.createSaveMark();
			const text = this.#document.toText();
			await writeHandle(handle, text);
			if (!this.#document.markSaved(mark)) {
				return true; // 쓰는 사이 다른 씬을 열었다. 저장 자리는 그 씬의 것이 아니다.
			}
			this.#diskFileTable.set(handle.name, text);
			if (handle !== this.#fileHandle) {
				this.#forgetSavePlace();
				this.#fileHandle = handle;
				this.#document.setSource({ ...this.#document.getSource(), name: handle.name.replace(SCENE_FILE_SUFFIX, "").replace(/\.json$/i, "") });
			}
			this.#showStatus(readViewerText("saved", [handle.name]));
			this.#tellNeededFiles();
			return true;
		}
		catch (error) {
			this.#reportError(error);
			return false;
		}
	}

	//==============================================================================
	// 다른 씬을 열거나 다른 자리에 저장하면 앞의 저장 자리는 쓰지 않는다.
	//==============================================================================
	#forgetSavePlace() {
		this.#fileHandle = null;
		this.#folderHandle = null;
	}

	//==============================================================================
	// 저장을 차례로 하기. (앞의 저장이 끝난 뒤에, 먼저 시작한 것이 늦게 끝나 새 것을 덮지 않게, 앞의 것을 그만두었으면 하지 않는다)
	//==============================================================================
	#queueSave(save) {
		const promise = this.#savePromise === null ? save() : this.#savePromise.then((isSaved) => isSaved ? save() : false);
		this.#savePromise = promise;
		const finish = () => {
			if (this.#savePromise === promise) {
				this.#savePromise = null;
			}
		};
		promise.then(finish, finish);
		return promise;
	}

	//==============================================================================
	// 씬과 함께 두어야 하는 파일 알리기.
	//==============================================================================
	#tellNeededFiles() {
		const madePathList = this.#document.getMadeFileList();
		const pathList = madePathList.length > 0 ? madePathList : this.#readUsedPathList();
		if (pathList.length > 0) {
			this.#toast(readViewerText(madePathList.length > 0 ? "madeFilesUnsaved" : "neededFiles", [pathList.slice(0, 3).join(", ") + (pathList.length > 3 ? " ..." : "")]), canWriteFiles() ? { action: { text: readViewerText("saveFolderShort"), click: () => this.executeCommand("saveFolder") } } : {});
		}
	}

	#readUsedPathList() {
		return [...this.#document.readFileTable().keys(), ...this.#document.getLinkedFileList()];
	}

	//==============================================================================
	// 폴더 하나에 씬과 쓰는 파일 모두 저장. (폴더에 쓰지 못하는 브라우저면 하나씩 내려받는다)
	//==============================================================================
	async #saveFolder(knownHandle = null) {
		try {
			if (typeof System.showDirectoryPicker !== "function") {
				const downloadMark = this.#document.createSaveMark();
				const downloadPathList = this.#document.getMadeFileList();
				for (const [path, contents] of this.#readFolderFiles(this.readSceneName())) {
					downloadBlob(new System.Blob([contents]), readFileName(path));
				}
				this.#document.markSaved(downloadMark);
				this.#document.markFilesSaved(downloadPathList, downloadMark);
				return true;
			}
			const chosen = await this.#chooseSafeFolder(knownHandle);
			if (chosen === null) {
				return false;
			}
			const { folderHandle, writtenTable, sceneName } = chosen;
			const mark = this.#document.createSaveMark();
			const madePathList = this.#document.getMadeFileList();
			const changedTable = new System.Map(System.Array.from(this.#readFolderFiles(sceneName)).filter(([path, contents]) => writtenTable.get(path) !== contents));
			await writeFolder(folderHandle, changedTable, (path, contents) => writtenTable.set(path, contents));
			if (!this.#document.markSaved(mark)) {
				return true; // 쓰는 사이 다른 씬을 열었다. 이 폴더는 그 씬의 자리가 아니다.
			}
			if (folderHandle !== this.#folderHandle) {
				this.#forgetSavePlace();
				this.#folderHandle = folderHandle;
				this.#document.setSource({ ...this.#document.getSource(), name: sceneName });
			}
			this.#document.markFilesSaved(madePathList, mark);
			this.#showStatus(readViewerText("savedFolder", [folderHandle.name, changedTable.size]));
			return true;
		}
		catch (error) {
			this.#reportError(error);
			return false;
		}
	}

	//==============================================================================
	// 폴더에 함께 쓸 것. (씬과 쓰는 파일, 지은 프리팹과 그 안에서 쓰는 파일, 경로 → 내용)
	//==============================================================================
	#readFolderFiles(sceneName) {
		const fileTable = new System.Map();
		const madePathList = this.#document.getMadeFileList();
		for (const path of [...this.#readUsedPathList(), ...madePathList, ...this.#document.readPrefabFileTable(madePathList).keys()]) {
			const bytes = this.#document.getFileBytes(path);
			if (bytes !== null) {
				fileTable.set(path, bytes);
			}
		}
		fileTable.set(sceneName + SCENE_FILE_SUFFIX, this.#document.toText());
		return fileTable;
	}

	//==============================================================================
	// 저장할 폴더 정하기. (이 씬의 것이 아닌 파일을 덮게 되면 묻는다, 그만두면 null)
	// - 이 씬이 그 폴더에 쓴 파일, 그리고 이 씬을 연 때나 마지막으로 쓴 때와 내용이 같은 파일은 이 씬의 것이다.
	//==============================================================================
	/**
	 * @param { FileSystemDirectoryHandle | null } knownHandle - 앞서 저장한 폴더. (없으면 고른다)
	 * @returns { Promise<object | null> } { folderHandle, writtenTable (이 씬이 그 폴더에 쓴 것), sceneName }.
	 */
	async #chooseSafeFolder(knownHandle) {
		const source = this.#document.getSource();
		const openedSceneName = source.isOnDisk === true ? readFileName(source.key) : null;
		const readKnownList = (path) => [path === openedSceneName ? source.originalText : (openedSceneName !== null ? source.openedFileTable.get(path) : undefined), this.#diskFileTable.get(path)].filter((contents) => contents !== undefined);
		for (let folderHandle = knownHandle !== null ? knownHandle : await chooseFolder(); folderHandle !== null; folderHandle = await chooseFolder()) {
			const sceneName = this.readSceneName() === readViewerText("untitled") ? folderHandle.name : this.readSceneName();
			const writtenTable = await this.#findWrittenTable(folderHandle);
			const newTable = new System.Map(System.Array.from(this.#readFolderFiles(sceneName)).filter(([path]) => !writtenTable.has(path)));
			const overwrittenPathList = await findOverwrittenPaths(folderHandle, newTable, readKnownList);
			const answer = overwrittenPathList.length > 0 ? await askOverwrite(folderHandle.name, overwrittenPathList) : "overwrite";
			if (answer !== "other") {
				return answer === "overwrite" ? { folderHandle: folderHandle, writtenTable: writtenTable, sceneName: sceneName } : null;
			}
		}
		return null;
	}

	async #findWrittenTable(folderHandle) {
		for (const { handle, fileTable } of this.#savedFolderList) {
			if (handle === folderHandle || await handle.isSameEntry(folderHandle)) {
				return fileTable;
			}
		}
		const saved = { handle: folderHandle, fileTable: new System.Map() };
		this.#savedFolderList.push(saved);
		return saved.fileTable;
	}

	//==============================================================================
	// 프리팹 파일 하나 저장.
	//==============================================================================
	async #savePrefabFile(path) {
		const mark = this.#document.createSaveMark();
		const bytes = this.#document.getFileBytes(path);
		try {
			if (canWriteFiles()) {
				const handle = await chooseSaveHandle(readPrefabName(path));
				if (handle === null) {
					return;
				}
				await writeHandle(handle, bytes);
				if (mark.scene !== this.#document.getScene()) {
					return;
				}
				this.#diskFileTable.set(handle.name, bytes);
				this.#showStatus(readViewerText("saved", [handle.name]));
			}
			else {
				downloadBlob(new System.Blob([bytes], { type: "application/json" }), readFileName(path));
			}
			this.#document.markFilesSaved([path], mark);
		}
		catch (error) {
			this.#reportError(error);
		}
	}

	//==============================================================================
	// 씬 파일로 내려받기. (만든 프리팹과 지형 파일도 함께)
	//==============================================================================
	downloadScene() {
		if (this.#document.getScene() !== null) {
			const mark = this.#document.createSaveMark();
			const madePathList = this.#document.getMadeFileList();
			for (const path of madePathList) {
				downloadBlob(new System.Blob([this.#document.getFileBytes(path)], { type: JSON_FILE_PATTERN.test(path) ? "application/json" : "application/octet-stream" }), readFileName(path));
			}
			this.#document.markFilesSaved(madePathList);
			downloadBlob(new System.Blob([this.#document.toText()], { type: "application/json" }), this.readSceneName() + SCENE_FILE_SUFFIX);
			this.#document.markSaved(mark);
		}
	}

	//==============================================================================
	// 지금 화면을 그림으로 내려받기. (격자와 손잡이는 빼고)
	//==============================================================================
	downloadImage() {
		if (this.#document.getScene() === null) {
			return;
		}
		this.#viewport.drawClean();
		this.#canvas.toBlob((blob) => {
			downloadBlob(blob, this.readSceneName() + ".png");
		});
	}

	//==============================================================================
	// 상태줄에 글 내기.
	//==============================================================================
	#showStatus(text, isError = false) {
		this.#status = { text: text, isError: isError };
		if (this.#appElement !== null) {
			this.#statusElement.textContent = text;
			this.#statusElement.classList.toggle("isError", isError);
		}
	}

	#toast(text, options = {}) {
		if (this.#appElement !== null) {
			showToast(this.#toastElement, text, options);
		}
	}

	//==============================================================================
	// 읽지 못한 까닭 내기.
	//==============================================================================
	#reportError(error) {
		System.console.error(error);
		if (this.#isCapture) {
			System.__sceneError = error.message;
			return;
		}
		const text = `${readViewerText("loadFailed")}: ${readErrorText(error)}`;
		this.#showStatus(text, true);
		this.#toast(text, { isError: true });
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 도구에 든 파일 읽기. (시작 틀의 지형과 폴리지, 내장 나무와 그림, 아니면 null)
//==============================================================================
function readBundledSceneFile(path) {
	const bytes = readBundledTerrainFile(path);
	return bytes !== null ? bytes : readBundledFoliageFile(path);
}

function readStoredLayout() {
	try {
		return { ...DEFAULT_LAYOUT, ...System.JSON.parse(System.localStorage.getItem(LAYOUT_STORAGE_KEY)) };
	}
	catch {
		return { ...DEFAULT_LAYOUT };
	}
}

//==============================================================================
// 씬 파일의 글 읽기. (깨진 것이면 빈 문서, 열 때 까닭을 알린다)
//==============================================================================
function readSceneData(jsonText) {
	try {
		return readSceneText(jsonText);
	}
	catch {
		return {};
	}
}

//==============================================================================
// 씬이나 모델의 주소에서 본 파일의 주소.
//==============================================================================
function composeFileAddress(path, baseAddress) {
	return new System.URL(path.split("/").map(System.encodeURIComponent).join("/"), baseAddress).href;
}

//==============================================================================
// 모델을 끼우는 자리. (isSlot 이 없으면 이름이 model 인 물체)
//==============================================================================
function findSlot(data) {
	const objects = readList(data, "objects");
	const slot = objects.find((object) => object.isSlot === true);
	const named = slot !== undefined ? slot : objects.find((object) => object.name === "model");
	return named !== undefined ? named : null;
}

//==============================================================================
// 자리에 모델을 넣은 문서. (자리가 없으면 만든다, 앞 모델의 클립은 버린다)
//==============================================================================
function attachModel(data, path) {
	const slot = findSlot(data);
	if (slot === null) {
		return { ...data, objects: [...readList(data, "objects"), { name: "model", isSlot: true, ...replaceModelPath({}, path) }] };
	}
	const { animation, mesh, prefab, ...rest } = slot;
	return writeValue(data, ["objects", { name: slot.name }], replaceModelPath(rest, path));
}

//==============================================================================
// 물체의 모델 바꾸기. (새로 놓는 VRM 은 저의 툰 재질로 그린다, VRM 끼리 바꾸면 켜고 끈 것을 따른다)
//==============================================================================
function replaceModelPath(object, path) {
	const { isMtoonFollowed, ...rest } = object;
	const isFollowed = VRM_FILE_PATTERN.test(path) && (isMtoonFollowed === true || object.model === undefined || !VRM_FILE_PATTERN.test(object.model));
	return isFollowed ? { ...rest, model: path, isMtoonFollowed: true } : { ...rest, model: path };
}

//==============================================================================
// 시작 틀에서 새 씬. (모델을 끼우는 빈 자리는 빼고, 카메라는 놓인 자리 그대로)
//==============================================================================
function createTemplateData(data) {
	const { name, ...rest } = data;
	return {
		...rest, objects: readList(data, "objects").filter((object) => object.isSlot !== true),
		cameras: readList(data, "cameras").map((camera) => {
			const { fit, ...cameraRest } = camera;
			return cameraRest;
		}),
	};
}


//==============================================================================
// 에디터 실행.
//==============================================================================
const sceneViewer = new SceneViewer();
System.sceneViewer = sceneViewer;
sceneViewer.run();
