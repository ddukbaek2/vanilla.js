//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Matrix4 } from "../base/matrix4.js";
import { Quaternion } from "../base/quaternion.js";
import { Vector3 } from "../base/vector3.js";
import { decodeStraightImage, readStraightPixels } from "../core/graphic/browsergraphiclimit.js";
import { ColorSpace, readColorSpace, readEngineColorSpace } from "../core/graphic/colorspace.js";
import { QualityItem, ShadowFilter } from "../core/qualitysettings.js";
import { isResponseSuccess } from "../resource/responsecheck.js";
import { Camera3D } from "./camera3d.js";
import { DrawQueue3D } from "./drawqueue3d.js";
import { EnvironmentMap } from "./environmentmap.js";
import { createSurfaceReader, FoliageData } from "./foliagedata.js";
import { HdrImage } from "./hdrimage.js";
import { LightmapBake } from "./lightmap.js";
import { LightProbeGroup } from "./lightprobegroup.js";
import { readCubeColorLookup, readStripColorLookup } from "./postprocessstack.js";
import { ProceduralSky } from "./proceduralsky.js";
import { ReflectionProbeGroup, ReflectionProbeRefresh } from "./reflectionprobe.js";
import { readBoundsCenter, readBoundsRadius, readFitShadow, readFitTransform, readFitView, readPositionBounds, readSkinnedBounds, transformBounds, transformDirection, transformPosition, uniteBounds } from "./scene3dbounds.js";
import { checkSceneAttachments, checkSceneCamera, checkSceneLightBaking, checkSceneMaterial, checkSceneNavigation, checkSceneObject, checkSceneParents, checkSceneSection, cloneSceneValue, COMMON_DRAW_OPTION_TABLE, isAbsolutePath, isDrawOrderFixed, isSameSceneValue, joinScenePath, mergeSceneRecord, parseSceneText, readFoliageLevels, readFoliageTypes, readMaterialType, readObjectMaterialNames, readTerrainLayers, readSceneDirectory, readSceneFileUrl, readScenePrefab, SCENE3D_KIND, SCENE3D_VERSION, SceneSection3D, TERRAIN_LAYER_TEXTURE_NAME_LIST, writeSceneText, readPartLightmapName, STREAMING_UNLOAD_RATIO } from "./scene3ddocument.js";
import { SceneError3D } from "./sceneerror3d.js";
import { convertTextureImage } from "./textureimage.js";
import { createFbxMaterialJson, readSceneFbx, readSceneModelFormat, writeSceneFbxTexture } from "./scene3dfbx.js";
import { applyEnvironmentSettings, applyLightSettings, applyPointLights, applyPostProcessSettings, applyScreenOutlineSettings, applySkySettings, applyToonSettings, createMaterialOptions, createObjectLight, createPostProcess, createSceneGeometry, createScreenOutline, encodeDisplayColor, hasRemovedSetting, isGiven, readDrawOptions, readMaterialTextureEntries } from "./scene3dsettings.js";
import { createSceneLightBake } from "./scene3dlightbake.js";
import { createTriangleSurface, readModelTriangles, readModelVertices, SceneFoliage, transformTriangles } from "./scene3dfoliage.js";
import { intersectRayBounds, intersectRaySphere, raycastParts, readModelParts } from "./scene3draycast.js";
import { SceneTerrain } from "./scene3dterrain.js";
import { SCREEN_OUTLINE_MAXIMUM_LINE_ID } from "./screenoutline.js";
import { ShadowAtlas, ShadowMap } from "./shadowmap.js";
import { SkinnedModel } from "./skinnedmodel.js";
import { findDrawableOptions } from "./skinnedmodelmesh.js";
import { TerrainData } from "./terraindata.js";
import { decodeGlbImage } from "./toon/glbmeshreader.js";
import { MeshBuilder } from "./toon/meshbuilder.js";
import { readMtoonDescription, readMtoonMaterials } from "./toon/mtoonmaterial.js";
import { MtoonMaterialSet } from "./toon/mtoonmaterialset.js";
import { ToonRenderer } from "./toon/toonrenderer.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const STALE_TASK = System.Symbol("staleTask"); // 지웠거나 컨텍스트를 잃어 그만둔 일. (던져서 그 일만 끝낸다)
const EMPTY_RECORD = System.Object.freeze({});
const EMPTY_TEXTURE_TABLE = new System.Map();
const DEFAULT_SHADOW_STRENGTH = 0.6; // LightEnvironment.setShadowMap 의 처음 값.
const DEFAULT_SHADOW_MARGIN = 0.05; // 그림자 판을 저절로 맞출 때 반지름에 더할 여유의 비율.
const DEFAULT_FIT_MARGIN = 1.1; // 카메라를 저절로 맞출 때 둘레에 둘 여유의 배.
const DEFAULT_PROBE_EXTENT = 5; // 반사 프로브가 구역을 적지 않았을 때의 반 변.
const SOURCE_VALUE_NAME_LIST = ["prefab", "streaming", "terrain", "foliage", "model", "isMtoonFollowed", "mesh", "material", "drawableMaterials", "drawOptions", "lightmapName", "lightmapNames"]; // 바뀌면 모형과 그리기 꼴을 다시 짓는 물체의 칸.
const DEFAULT_STREAMING_BUDGET = 4; // 나눠 읽기가 한 프레임에 쓰는 시간. (밀리초)
const STREAMING_FRAME_TIMEOUT = 100; // 화면 프레임이 오지 않을 때 기다릴 시간. (밀리초, 가려진 탭)
const MOTION_SAMPLE_COUNT = 12; // 클립이 지나는 자리를 재는 자세의 수.
const BYTE_SCALE = 1 / 255;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 읽은 파일을 바이트 배열로. (ArrayBuffer 와 다른 뷰도 받는다)
//==============================================================================
function readFileBytes(file, path) {
	if (file instanceof System.Uint8Array) {
		return file;
	}
	if (file instanceof System.ArrayBuffer) {
		return new System.Uint8Array(file);
	}
	if (System.ArrayBuffer.isView(file)) {
		return new System.Uint8Array(file.buffer, file.byteOffset, file.byteLength);
	}
	throw new SceneError3D("fileUnreadable", `Scene3D: 파일 ${path} 을(를) 읽지 못했다. (읽는 함수가 Uint8Array 를 돌려주지 않았다)`, { pathList: [path] });
}

//==============================================================================
// 다음 화면 프레임까지 기다리기. (가려진 탭처럼 프레임이 오지 않으면 잠시 뒤에 잇는다)
//==============================================================================
function waitForFrame() {
	return new System.Promise((resolve) => {
		const timer = System.setTimeout(resolve, STREAMING_FRAME_TIMEOUT);
		if (typeof System.requestAnimationFrame === "function") {
			System.requestAnimationFrame(() => {
				System.clearTimeout(timer);
				resolve();
			});
		}
	});
}

//==============================================================================
// 상자까지의 거리. (안이면 0)
//==============================================================================
function readBoundsDistance(bounds, position) {
	return System.Math.hypot(...position.map((value, axis) => System.Math.max(bounds.minimum[axis] - value, 0, value - bounds.maximum[axis])));
}

//==============================================================================
// 바이트 배열만 담은 ArrayBuffer. (뷰가 버퍼 전체면 그 버퍼 그대로)
//==============================================================================
function readArrayBuffer(bytes) {
	return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
}

//==============================================================================
// 물체를 구웠을 때의 이름. (lightmapName, 없으면 물체의 이름)
//==============================================================================
function readLightmapName(data) {
	return isGiven(data.lightmapName) ? data.lightmapName : data.name;
}

//==============================================================================
// 충돌이 읽을 자리. (그리는 자리와 같고, 적힌 회전의 길이만 1 로 맞춘다)
// - 그리는 자리는 적힌 회전을 그대로 쓴다. 소수 몇 자리로 적은 회전은 길이가 1 에서 조금 벗어나, 그대로 쓰면 러스트 엔진과 충돌 모양의 끝자리가 달라 구운 길 찾기 파일이 낡은 것으로 읽힌다.
//==============================================================================
function composeCollisionMatrix(parentRecord, data, worldMatrix) {
	const isParentSame = parentRecord === null || parentRecord.collisionMatrix === parentRecord.worldMatrix;
	if (isParentSame && !isGiven(data.rotation)) {
		return worldMatrix;
	}
	const matrix = parentRecord !== null ? parentRecord.collisionMatrix.clone() : Matrix4.createIdentity();
	if (isGiven(data.position)) {
		matrix.translate(data.position[0], data.position[1], data.position[2]);
	}
	if (isGiven(data.rotation)) {
		matrix.multiply(Matrix4.createRotationFromQuaternion(Quaternion.create(data.rotation[0], data.rotation[1], data.rotation[2], data.rotation[3]).normalize()));
	}
	if (isGiven(data.scale)) {
		matrix.scale(data.scale[0], data.scale[1], data.scale[2]);
	}
	if (isGiven(data.terrain) || isGiven(data.foliage)) {
		const elements = matrix.getElements(); // 지형과 뿌리기는 옮기기만 한다.
		return Matrix4.createTranslation(elements[12], elements[13], elements[14]);
	}
	return matrix;
}

//==============================================================================
// 래디언스 .hdr 파일인지. (첫머리의 "#?")
//==============================================================================
function isHdrFile(bytes) {
	return bytes.length > 2 && bytes[0] === 0x23 && bytes[1] === 0x3f;
}

//==============================================================================
// 그림 파일 풀기. (알파를 곱하지 않고 색 프로필로 바꾸지 않는다, TGA 와 PSD 도 푼다)
//==============================================================================
function decodeImageBytes(bytes) {
	return decodeStraightImage(new System.Blob([convertTextureImage(bytes)]), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
}

//==============================================================================
// 큐브 한 면의 선형 RGBA. (.hdr 은 그대로, 보통 그림은 sRGB 를 푼다)
//==============================================================================
async function readFacePixels(webGL2RenderingContext, bytes) {
	if (isHdrFile(bytes)) {
		const hdrImage = HdrImage.decode(bytes);
		return { size: hdrImage.getWidth(), data: hdrImage.getData() };
	}
	const image = await decodeImageBytes(bytes);
	const pixels = readStraightPixels(webGL2RenderingContext, image).data;
	const data = new System.Float32Array(pixels.length);
	for (let index = 0; index < pixels.length; ++index) {
		const value = pixels[index] * BYTE_SCALE;
		data[index] = index % 4 === 3 ? value : (value <= 0.04045 ? value / 12.92 : System.Math.pow((value + 0.055) / 1.055, 2.4));
	}
	return { size: image.width, data: data };
}


//==============================================================================
// 3D 씬의 물체 하나. (모형이나 기본 도형 하나와 그 자리, 재질, 애니메이션, 유니티의 GameObject 하나와 그 Renderer 자리)
// - Scene3D 가 짓는다. findObject, addObject 로 받는다. 값은 모두 씬의 문서에 있고 이것은 그 이름을 쥔 손잡이라, 고친 값은 toJsonText 에 그대로 담긴다.
// - 파일을 읽는 고침(모형, 재질)은 다 읽으면 풀리는 프로미스를 돌려준다. 읽는 동안에는 앞의 모습으로 그린다. 읽지 못하면 문서도 앞의 값으로 돌아가고 거절된다.
//==============================================================================
/**
 * @example <caption>빈 자리에 여우를 넣고 걷게 하기</caption>
 * import { Scene3D } from "./vanilla.js";
 * const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
 * const scene = await Scene3D.loadFromUrl(canvas.getContext("webgl2"), "tools/sceneviewer/scenes/studio.scene3d.json");
 * const object = scene.findObject("model");
 * await object.setModel("fox.glb", new Uint8Array(await (await fetch("examples/ancientmountain/assets/fox.glb")).arrayBuffer()));
 * object.setSettings({ animation: { clip: "Walk" } });
 * scene.update(0.5);
 * scene.draw();
 * if (object.getAnimationTime() !== 0.5) {
 * 	throw new Error("the clip should move");
 * }
 * scene.destroy();
 */
export class SceneObject3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Scene3D } */ #scene;
	/** @private @type { object } */ #record; // 씬이 쥔 이 물체의 지금 상태.

	//==============================================================================
	// 생성. (Scene3D 가 짓는다, 직접 짓지 않는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { Scene3D } scene - 물체가 든 씬.
	 * @param { object } record - 씬이 쥔 물체의 상태.
	 * @private
	 */
	constructor(scene, record) {
		super();

		this.#scene = scene;
		this.#record = record;
	}

	//==============================================================================
	// 이름 반환.
	//==============================================================================
	/**
	 * @returns { string } 이름. (씬 안에서 하나뿐이다)
	 */
	getName() {
		return this.#record.data.name;
	}

	//==============================================================================
	// 태그 반환. (게임이 물체를 고르는 표시, 씬 파일의 tag, Scene3D.findObjectsByTag 로 찾는다)
	//==============================================================================
	/**
	 * @returns { string } 태그. (적지 않았으면 빈 글)
	 */
	getTag() {
		const tag = this.#record.data.tag;
		return isGiven(tag) ? tag : "";
	}

	//==============================================================================
	// 사용자 데이터 반환. (게임이 읽는 자유로운 값, 씬 파일의 userData, 엔진은 읽지 않는다)
	//==============================================================================
	/**
	 * @returns { object } 이름마다의 값. (사본, 적지 않았으면 빈 객체, 고치려면 setSettings 의 userData)
	 * @example <caption>문이 이끄는 곳을 읽기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * const door = await scene.addObject({ name: "door", tag: "portal", userData: { target: "cave", level: 3 } });
	 * if (door.getTag() !== "portal" || door.getUserData().target !== "cave") {
	 * 	throw new Error("the door should know its target");
	 * }
	 * scene.destroy();
	 */
	getUserData() {
		const userData = this.#record.data.userData;
		return isGiven(userData) ? cloneSceneValue(userData) : {};
	}

	//==============================================================================
	// 모형을 끼우는 빈 자리인지 반환. (씬 파일의 isSlot)
	//==============================================================================
	/**
	 * @returns { boolean } 빈 자리로 적었으면 true. (모형을 끼운 뒤에도 true)
	 */
	isSlot() {
		return this.#record.data.isSlot === true;
	}

	//==============================================================================
	// 값 반환. (씬 파일의 칸 이름 그대로, 사본)
	//==============================================================================
	/**
	 * @returns { object } 적은 칸. (적지 않은 칸은 없다, 돌아가는 클립의 시각은 지금 값)
	 */
	getSettings() {
		return this.#scene.readObjectSettings(this.#record);
	}

	//==============================================================================
	// 값 고치기. (씬 파일의 칸 이름으로 준 칸만 고친다, null 은 그 칸을 지워 처음 값으로)
	// - 자리와 보임, 애니메이션은 다음 그리기에 바로 걸린다. 모형, 도형, 재질은 읽은 뒤에 걸린다.
	// - 이름은 바꾸지 못한다. (부모와 카메라가 이름으로 가리킨다, Scene3D.renameObject 로 바꾼다)
	//==============================================================================
	/**
	 * @param { object } values - 고칠 칸. (parent, position, rotation, scale, isVisible, isSlot, tag, userData, prefab, terrain, foliage, model, isMtoonFollowed, mesh, fit, material, drawableMaterials, animation, morphWeights, lightmapName, lightmapNames, lightBaking, drawOptions, light)
	 * @returns { Promise<void> } 다 걸리면 풀린다. (꼴이 틀리면 바로 던지고, 파일을 읽지 못하면 거절된다)
	 * @example <caption>상자를 돌려 놓고 그림자를 끄기</caption>
	 * import { Scene3D, Quaternion } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * const box = await scene.addObject({ name: "box", mesh: { type: "box" } });
	 * const rotation = Quaternion.createFromEuler(0, Math.PI / 4, 0);
	 * await box.setSettings({ position: [0, 0.5, 0], rotation: [rotation.x, rotation.y, rotation.z, rotation.w], drawOptions: { castsShadow: false } });
	 * if (box.getWorldMatrix().getElements()[13] !== 0.5) {
	 * 	throw new Error("the box should be lifted");
	 * }
	 * scene.destroy();
	 */
	setSettings(values) {
		return this.#scene.changeObject(this.#record, values);
	}

	//==============================================================================
	// 모형 바꿔 끼우기. (뷰어의 빈 자리, 도형이 있던 물체면 도형 대신 모형이 된다)
	// - 앞 모형의 애니메이션과 모프 값은 지운다. (다른 모형의 이름이라 뜻이 없다)
	//==============================================================================
	/**
	 * @param { string | null } file - 모형 파일의 경로. (.glb, .vrm 같은 GLB 나 이진 .fbx, 확장자가 아니라 파일의 첫머리로 가른다, 씬 파일에서 본 자리, null 이면 비운다)
	 * @param { Uint8Array | ArrayBuffer | null } [bytes] - 이미 받은 파일. (주면 그 경로를 읽지 않고 이것을 쓴다, 끌어다 놓은 파일, 같은 경로로 다시 주면 새 파일로 갈아 끼운다)
	 * @returns { Promise<void> } 다 읽어 걸리면 풀린다. (읽지 못하면 앞의 모형을 두고 거절된다)
	 */
	setModel(file, bytes = null) {
		const values = { prefab: null, terrain: null, foliage: null, model: file, mesh: null, animation: null, morphWeights: null, streaming: null, lightmapNames: null };
		if (file === null || bytes === null) {
			return this.#scene.changeObject(this.#record, values);
		}
		return this.#scene.changeObjectFile(this.#record, values, file, bytes);
	}

	//==============================================================================
	// 모형 반환.
	//==============================================================================
	/**
	 * @returns { SkinnedModel | null } 이 물체의 모형. (기본 도형이거나 비었거나 아직 읽는 중이면 null, 씬의 것이라 지우지 않는다)
	 */
	getModel() {
		return this.#scene.takeObjectModel(this.#record);
	}

	//==============================================================================
	// 모형 파일에서 다 읽지 못한 것 반환. (FBX 가 가리키는 텍스처 파일이 없거나 풀 수 없는 꼴인 것, 메시가 없는 것, 왼손 좌표, 사이 셰이프, 읽지 않는 디포머와 노드의 칸, 되는 만큼만 그린다)
	//==============================================================================
	/**
	 * - 코드: noMesh (그릴 메시가 없음), textureMissing (텍스처 파일이 없음), textureUnreadable (풀지 못하는 그림), leftHandedAxes (왼손 좌표), inBetweenShape (사이 셰이프), unknownDeformer (읽지 않는 디포머), tooManyShapes (그리는 수를 넘은 블렌드 셰이프), sphericRotation (SphericXYZ 회전 차례), inheritType (InheritType).
	 * @returns { Array<{ code: string, nameList: Array<string>, pathList: Array<string>, text: string }> } 다 읽지 못한 것마다 코드, 파일에 적힌 이름들(텍스처, 블렌드 셰이프, 디포머, 노드), 찾은 자리들(textureMissing 만), 콘솔에 적는 글. (모두 읽었거나 모형이 없으면 빈 배열, 다른 언어로 보이려면 코드로 글을 고른다)
	 * @example <caption>모형을 끼운 뒤 없는 텍스처를 알리기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * const object = await scene.addObject({ name: "model", isSlot: true, fit: { size: 1.8 } });
	 * const response = await fetch("examples/ancientmountain/assets/mannequin.fbx");
	 * await object.setModel("mannequin.fbx", new Uint8Array(await response.arrayBuffer()));
	 * for (const warning of object.getModelWarningList()) {
	 * 	console.log(warning.code, warning.nameList.join(", "));
	 * }
	 * scene.destroy();
	 */
	getModelWarningList() {
		const modelEntry = this.#record.modelEntry;
		return modelEntry !== null ? modelEntry.warningList.map((warning) => ({ ...warning, nameList: warning.nameList.slice(), pathList: warning.pathList.slice() })) : [];
	}

	//==============================================================================
	// 클립 이름 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<string> } 모형 파일에 든 애니메이션 클립의 이름. (모형이 없으면 빈 배열)
	 */
	getAnimationNameList() {
		const model = this.#record.model;
		return model !== null ? model.getAnimationNameList() : [];
	}

	//==============================================================================
	// 클립의 시각 반환.
	//==============================================================================
	/**
	 * @returns { number } 초. (클립을 고르지 않았으면 0)
	 */
	getAnimationTime() {
		return this.#record.time;
	}

	//==============================================================================
	// 월드 행렬 반환. (부모까지 곱한 물체의 자리, 모형을 맞춘 fit 의 배율은 들지 않는다)
	//==============================================================================
	/**
	 * @returns { Matrix4 } 월드 행렬. (사본)
	 */
	getWorldMatrix() {
		this.#scene.refreshLayout();
		return this.#record.worldMatrix.clone();
	}

	//==============================================================================
	// 모형 좌표의 경계 상자 반환. (기본 자세, fit 과 물체의 배율을 걸기 전의 크기)
	//==============================================================================
	/**
	 * @returns { { minimum: Array<number>, maximum: Array<number> } | null } 상자. (비었거나 아직 읽는 중이면 null)
	 */
	getModelBounds() {
		return cloneSceneValue(this.#record.restBounds);
	}

	//==============================================================================
	// 이 물체가 놓은 프리팹 안의 물체 반환. (프리팹 안의 프리팹까지 모두)
	// - 이름은 "놓은 물체/안의 물체" 꼴이라 Scene3D.findObject 로도 찾는다. 읽기만 한다. (고치려면 원본 파일을 고치고 Scene3D.reloadPrefab)
	//==============================================================================
	/**
	 * @returns { Array<SceneObject3D> } 안의 물체. (그리는 차례, 프리팹이 아니거나 아직 읽는 중이면 빈 배열)
	 * @example <caption>나무 하나를 두 자리에 놓기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const treeText = JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "trunk", mesh: { type: "cylinder" } }, { name: "leaf", parent: "trunk", tag: "leaf", mesh: { type: "sphere" }, position: [0, 1, 0] }] });
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setFileBytes("tree.scene3d.json", new TextEncoder().encode(treeText));
	 * const [first, second] = await scene.addObjectList([{ name: "tree 1", prefab: "tree.scene3d.json" }, { name: "tree 2", prefab: "tree.scene3d.json", position: [3, 0, 0] }]);
	 * if (second.getPrefabObjectList()[1].getName() !== "tree 2/leaf" || scene.findObjectsByTag("leaf").length !== 2 || scene.findObject("tree 1/leaf").getPrefabRoot() !== first) {
	 * 	throw new Error("two trees should stand");
	 * }
	 * scene.destroy();
	 */
	getPrefabObjectList() {
		return this.#record.partList.map((part) => part.object);
	}

	//==============================================================================
	// 그리는 지형 반환. (물체의 terrain, 광선으로 맞히기와 조각의 단계 같은 것을 볼 때)
	//==============================================================================
	/**
	 * @returns { Terrain3D | null } 지형. (지형이 아니거나 아직 읽는 중이면 null, 씬의 것이라 지우지 않고, 고친 값은 문서에 담기지 않는다)
	 */
	getTerrain() {
		this.#scene.refreshLayout();
		const terrain = this.#record.terrain;
		return terrain !== null ? terrain.getTerrain() : null;
	}

	//==============================================================================
	// 지형 자료 반환. (높이와 레이어 무게, 같은 파일을 쓰는 물체는 하나를 나눠 쓴다)
	// - 고친 뒤에는 바뀐 네모를 updateTerrainHeights 나 updateTerrainWeights 나 updateTerrainHoles 에 준다. 고친 것은 씬의 글이 아니라 writeBytes 로 낸 지형 파일에 담긴다.
	//==============================================================================
	/**
	 * @returns { TerrainData | null } 지형 자료. (지형이 아니거나 아직 읽는 중이면 null)
	 */
	getTerrainData() {
		const terrain = this.#record.terrain;
		return terrain !== null ? terrain.getDataEntry().data : null;
	}

	//==============================================================================
	// 월드 자리의 땅 높이 읽기. (캐릭터의 발, 물건 놓기)
	//==============================================================================
	/**
	 * @param { number } x - 월드 x.
	 * @param { number } z - 월드 z.
	 * @returns { number | null } 월드 y. (지형 밖이면 가장 가까운 가장자리, 지형이 아니거나 아직 읽는 중이면 null)
	 * @example <caption>지형을 놓고 땅의 높이에 공 세우기</caption>
	 * import { Scene3D, TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64 });
	 * terrainData.raiseHeights({ x: 32, z: 32, radius: 20, strength: 6 });
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setFileBytes("ground.terrain", terrainData.writeBytes());
	 * const ground = await scene.addObject({ name: "ground", position: [-32, 0, -32], terrain: { file: "ground.terrain", layers: [{ color: [0.2, 0.4, 0.1] }] } });
	 * await scene.addObject({ name: "ball", mesh: { type: "sphere" }, position: [0, ground.readTerrainHeight(0, 0) + 0.5, 0] });
	 * if (ground.readTerrainHeight(0, 0) !== 6) {
	 * 	throw new Error("the ball should stand on the hill");
	 * }
	 * scene.destroy();
	 */
	readTerrainHeight(x, z) {
		const terrain = this.getTerrain();
		return terrain !== null ? terrain.readWorldHeight(this.getTerrainData(), x, z) : null;
	}

	//==============================================================================
	// 고친 지형 높이 올리기. (같은 지형 자료를 쓰는 물체 모두, 물체와 장면의 경계 상자도 다시 잰다)
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } | null } [region] - 바뀐 네모. (TerrainData 의 편집 함수가 돌려준 것, null 이면 하지 않는다, 주지 않으면 전체)
	 * @example <caption>폭발로 땅 파기</caption>
	 * import { Scene3D, TerrainData } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setFileBytes("ground.terrain", TerrainData.create({ resolution: 65, width: 64, depth: 64 }).writeBytes());
	 * const ground = await scene.addObject({ name: "ground", terrain: { file: "ground.terrain" } });
	 * ground.updateTerrainHeights(ground.getTerrainData().raiseHeights({ x: 20, z: 20, radius: 4, strength: -1.5 }));
	 * if (ground.readTerrainHeight(20, 20) !== -1.5) {
	 * 	throw new Error("there should be a hole");
	 * }
	 * scene.destroy();
	 */
	updateTerrainHeights(region = undefined) {
		this.#scene.updateObjectTerrain(this.#record, region, "heights");
	}

	//==============================================================================
	// 고친 지형 레이어 무게 올리기. (같은 지형 자료를 쓰는 물체 모두)
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } | null } [region] - 무게 그림의 바뀐 네모. (TerrainData.paintLayer 가 돌려준 것, null 이면 하지 않는다, 주지 않으면 전체, 레이어 수를 바꿨으면 주지 않는다)
	 */
	updateTerrainWeights(region = undefined) {
		this.#scene.updateObjectTerrain(this.#record, region, "weights");
	}

	//==============================================================================
	// 고친 지형 구멍 올리기. (같은 지형 자료를 쓰는 물체 모두, 충돌과 길 찾기는 ScenePhysics3D 와 SceneNavigation3D 가 다음에 맞출 때 따라온다)
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } | null } [region] - 바뀐 칸의 네모. (TerrainData 의 paintHoles, setHole, writeHoles 가 돌려준 것, null 이면 하지 않는다, 주지 않으면 전체)
	 * @example <caption>땅에 동굴의 입구 뚫기</caption>
	 * import { Scene3D, TerrainData, Vector3 } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setFileBytes("ground.terrain", TerrainData.create({ resolution: 65, width: 64, depth: 64 }).writeBytes());
	 * const ground = await scene.addObject({ name: "ground", terrain: { file: "ground.terrain" } });
	 * ground.updateTerrainHoles(ground.getTerrainData().paintHoles({ x: 20, z: 20, radius: 2 }));
	 * if (scene.raycast(Vector3.create(20, 10, 20), Vector3.create(0, -1, 0)) !== null) {
	 * 	throw new Error("the ray should fall into the hole");
	 * }
	 * scene.destroy();
	 */
	updateTerrainHoles(region = undefined) {
		this.#scene.updateObjectTerrain(this.#record, region, "holes");
	}

	//==============================================================================
	// 지형 자료를 통째로 바꿔 끼우기. (TerrainData.createResized 로 크기와 해상도를 바꾼 것이나 게임이 그 자리에서 지은 땅, 같은 지형 자료를 쓰는 물체 모두)
	// - 물체의 자리와 레이어와 재질은 그대로다. 충돌과 길 찾기는 ScenePhysics3D 와 SceneNavigation3D 가 다음에 맞출 때 따라오고, 심은 것은 snapFoliage 로 새 땅에 다시 붙인다.
	// - 넘긴 자료는 씬의 것이 된다. 앞의 자료는 씬이 더 쓰지 않으니 getTerrainData 로 다시 받는다.
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData - 새 지형 자료. (레이어 수가 지금 자료와 같아야 한다)
	 * @returns { boolean } 바꿨으면 true. (지형이 아니거나 아직 읽는 중이거나 레이어 수가 다르면 false)
	 * @example <caption>땅을 두 배로 넓히기</caption>
	 * import { Scene3D, TerrainData } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setFileBytes("ground.terrain", TerrainData.create({ resolution: 65, width: 64, depth: 64 }).writeBytes());
	 * const ground = await scene.addObject({ name: "ground", terrain: { file: "ground.terrain" } });
	 * ground.setTerrainData(ground.getTerrainData().createResized({ resolution: 129, width: 128, depth: 128, isStretched: false }));
	 * console.log(ground.getTerrain().getBounds().maximum[0]);
	 * scene.destroy();
	 */
	setTerrainData(terrainData) {
		return this.#scene.replaceTerrainData(this.#record, terrainData);
	}

	//==============================================================================
	// 그리는 뿌리기 반환. (물체의 foliage, 광선으로 하나 집기와 그린 수 같은 것을 볼 때)
	//==============================================================================
	/**
	 * @returns { Foliage3D | null } 뿌리기. (뿌리기가 아니거나 아직 읽는 중이면 null, 씬의 것이라 지우지 않고, 고친 값은 문서에 담기지 않는다)
	 */
	getFoliage() {
		this.#scene.refreshLayout();
		const foliage = this.#record.foliage;
		return foliage !== null ? foliage.getFoliage() : null;
	}

	//==============================================================================
	// 뿌리기 자료 반환. (심은 것과 종류의 심는 값, 같은 파일을 쓰는 물체는 하나를 나눠 쓴다, 자리는 물체의 자리에서 잰다)
	// - 고친 뒤에는 updateFoliage 를 부른다. 고친 것은 씬의 글이 아니라 writeBytes 로 낸 뿌리기 파일에 담긴다.
	//==============================================================================
	/**
	 * @returns { FoliageData | null } 뿌리기 자료. (뿌리기가 아니거나 아직 읽는 중이면 null)
	 */
	getFoliageData() {
		const foliage = this.#record.foliage;
		return foliage !== null ? foliage.getDataEntry().data : null;
	}

	//==============================================================================
	// 고친 뿌리기 자료 알리기. (같은 자료를 쓰는 물체 모두, 물체와 장면의 경계 상자도 다시 잰다)
	//==============================================================================
	/**
	 * @example <caption>게임 중에 풀을 심고 지나간 자리는 지우기</caption>
	 * import { FoliageData, Scene3D } from "./vanilla.js";
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ name: "Grass", levels: [{ source: "", endDistance: 40 }], density: 4, windInfluence: 1 });
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setFileBytes("field.foliage", foliageData.writeBytes());
	 * await scene.addObject({ name: "ground", mesh: { type: "plane", width: 20, depth: 20 } });
	 * const field = await scene.addObject({ name: "field", foliage: { file: "field.foliage", surface: "ground", wind: { strength: 0.3 }, types: [{ levels: [{ mesh: { type: "grassTuft", height: 0.4 } }] }] } });
	 * field.getFoliageData().scatter(0, { x: 0, z: 0, radius: 6 }, field.createFoliageSurface());
	 * field.getFoliageData().erase({ x: 0, z: 0, radius: 1 });
	 * field.updateFoliage();
	 * if (field.getFoliageData().getInstanceCount() === 0 || field.getBounds() === null) {
	 * 	throw new Error("the field should be covered");
	 * }
	 * scene.destroy();
	 */
	updateFoliage() {
		this.#scene.updateObjectFoliage(this.#record);
	}

	//==============================================================================
	// 뿌리기를 심을 면 짓기. (foliage 의 surface 가 가리키는 지형이나 물체, FoliageData 의 scatter 와 placeInstance 와 snapToSurface 에 준다)
	// - 뿌리기의 좌표로 읽는다. 지형은 지금 높이를 그때그때 읽고, 모형과 도형은 지금 놓인 모습을 담아 둔다. (옮겼으면 다시 짓는다)
	//==============================================================================
	/**
	 * @returns { ((x: number, z: number, layerIndex: number) => { height: number, normal: { x: number, y: number, z: number }, layerWeight?: number } | null) | null } 면. (surface 를 적지 않았거나 그 물체가 없거나 아직 읽는 중이면 null)
	 */
	createFoliageSurface() {
		return this.#scene.createObjectFoliageSurface(this.#record);
	}

	//==============================================================================
	// 심은 것을 땅에 다시 붙이기. (지형을 깎거나 땅이 된 물체를 옮긴 뒤, updateFoliage 까지 한다)
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } | null } [region] - 바뀐 지형 높이의 네모. (TerrainData 의 편집 함수가 돌려준 것, null 이면 하지 않는다, 주지 않으면 심은 것 모두)
	 * @returns { object | null } 바뀐 것. (FoliageData.snapToSurface 의 결과, revertChange 로 되돌린다, 없으면 null)
	 * @example <caption>언덕을 올리면 그 위의 풀이 따라 오르기</caption>
	 * import { FoliageData, Scene3D, TerrainData } from "./vanilla.js";
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ density: 1 });
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setFileBytes("ground.terrain", TerrainData.create({ resolution: 65, width: 64, depth: 64 }).writeBytes());
	 * scene.setFileBytes("field.foliage", foliageData.writeBytes());
	 * const ground = await scene.addObject({ name: "ground", terrain: { file: "ground.terrain" } });
	 * const field = await scene.addObject({ name: "field", parent: "ground", foliage: { file: "field.foliage", surface: "ground", types: [{ levels: [{ mesh: { type: "grassTuft" } }] }] } });
	 * const id = field.getFoliageData().addInstance(0, { position: [32, 0, 32] }).added.ids[0];
	 * const region = ground.getTerrainData().raiseHeights({ x: 32, z: 32, radius: 10, strength: 3 });
	 * ground.updateTerrainHeights(region);
	 * field.snapFoliage(region);
	 * if (field.getFoliageData().getInstance(id).position.y !== 3) {
	 * 	throw new Error("the grass should stand on the hill");
	 * }
	 * scene.destroy();
	 */
	snapFoliage(region = undefined) {
		return this.#scene.snapObjectFoliage(this.#record, region);
	}

	//==============================================================================
	// 다른 물체의 아래와 속에 든 심은 것 찾기. (풀밭에 집이나 길을 놓은 뒤, FoliageData.removeInstances 로 지우고 updateFoliage 를 부른다)
	// - 도형과 모형의 지금 놓인 모습으로 본다. (프리팹이면 안의 것까지, 딸린 물체는 따로 부른다) 지형과 뿌리기에는 든 것이 없다.
	//==============================================================================
	/**
	 * @param { SceneObject3D } object - 볼 물체. (같은 씬의 것)
	 * @param { object } [options] - { heightAbove = 2, depthBelow = 0.05, margin = 0 }. (FoliageData.findInstancesUnderTriangles)
	 * @param { Array<number> | null } [typeIndexes] - 볼 종류들. (null 이면 모두)
	 * @returns { Array<number> } 번호들. (작은 것부터)
	 * @example <caption>풀밭에 집을 놓고 그 자리의 풀 비우기</caption>
	 * import { FoliageData, Scene3D } from "./vanilla.js";
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ density: 4 });
	 * foliageData.scatter(0, { x: 0, z: 0, radius: 8 }, () => ({ height: 0 }));
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setFileBytes("field.foliage", foliageData.writeBytes());
	 * const field = await scene.addObject({ name: "field", foliage: { file: "field.foliage", types: [{ levels: [{ mesh: { type: "grassTuft" } }] }] } });
	 * const house = await scene.addObject({ name: "house", mesh: { type: "box", width: 4, height: 3, depth: 4 }, position: [0, 1.5, 0] });
	 * field.getFoliageData().removeInstances(field.findFoliageUnder(house, { margin: 0.3 }));
	 * field.updateFoliage();
	 * if (field.getFoliageData().findInstances(0, 0, 2).length !== 0) {
	 * 	throw new Error("the floor should be clear");
	 * }
	 * scene.destroy();
	 */
	findFoliageUnder(object, options = {}, typeIndexes = null) {
		return this.#scene.findObjectFoliageUnder(this.#record, object.#record, options, typeIndexes);
	}

	//==============================================================================
	// 안쪽을 읽어 두었는지. (streaming 을 적은 물체가 가까워 읽혔으면 참, 적지 않은 물체는 늘 참)
	//==============================================================================
	/**
	 * @returns { boolean } 안의 물체를 찾고 그릴 수 있으면 참.
	 */
	isStreamedIn() {
		return this.#record.root !== null || !isGiven(this.#record.data.streaming) || this.#record.prefabKey !== "";
	}

	//==============================================================================
	// 이 물체를 품은 프리팹의 자리 반환. (씬 문서에 적힌 물체, 화면에서 고른 것이 프리팹의 안쪽인지 볼 때)
	//==============================================================================
	/**
	 * @returns { SceneObject3D | null } 프리팹을 놓은 물체. (프리팹 안의 물체가 아니면 null)
	 */
	getPrefabRoot() {
		const root = this.#record.root;
		return root !== null ? root.object : null;
	}

	//==============================================================================
	// 월드의 경계 상자 반환. (기본 자세의 모형이나 도형, 클립으로 움직여도 그대로다, 프리팹을 놓은 물체면 안의 것 모두)
	//==============================================================================
	/**
	 * @returns { { minimum: Array<number>, maximum: Array<number> } | null } 상자. (비었거나 아직 읽는 중이면 null)
	 */
	getBounds() {
		this.#scene.refreshLayout();
		return cloneSceneValue(this.#record.worldBounds);
	}
}


//==============================================================================
// 3D 씬. (.scene3d.json 하나로 카메라, 빛, 환경, 그림자, 툰, 후처리, 재질, 물체를 짓고 그리고 저장한다, 유니티의 씬 파일, 언리얼의 레벨 자리)
// - 같은 씬 파일과 같은 모형 파일이면 어느 도구에서 열어도 같은 화면이다. 팀마다 뷰어를 따로 짓지 않고 씬 파일 하나를 나눠 쓴다.
// - 새 렌더러가 아니다. ToonRenderer, DrawQueue3D, ShadowMap, ShadowAtlas, EnvironmentMap, PostProcessStack, ScreenOutline, SkinnedModel 을 문서대로 조립한다.
//   그래서 화면은 같은 값으로 손수 조립한 것과 바이트까지 같다.
// - 문서가 하나뿐인 원본이다. 고치는 함수는 모두 문서를 고치고 엔진 객체를 문서에 맞춘다. 그래서 toJsonText 가 곧 지금 상태이고, 읽고 저장하고 다시 읽으면 같은 화면이다.
//   엔진 객체(getRenderer, getPostProcess 같은 것)를 바로 고친 것은 문서에 담기지 않는다.
// - 읽기: loadFromUrl(주소) 나 createFromFiles(글, 파일 읽는 함수). 파일 경로는 씬 파일이 든 폴더에서의 자리다. 빈 씬은 new Scene3D 로 짓는다.
// - 고치기: 구역은 setSettings(SceneSection3D.x, 값), 카메라는 setCameraSettings, 재질은 setMaterialSettings, 물체는 addObject, removeObject, findObject 다.
//   준 칸만 고치고 null 은 그 칸을 지워 처음 값으로 돌린다. 파일을 읽는 고침은 부른 차례대로 하나씩 하고, 다 걸리면 풀리는 프로미스를 돌려준다.
// - 그리기: 프레임마다 update(흐른 시간) 와 draw(). 캔버스 하나면 draw() 가 캔버스 전체에 그린다. 엔진 씬 안에서는 attachToView(ToonView3D) 로 노드 사각형에 그린다.
// - 적지 않은 구역은 쓰지 않는다. (postProcess, screenOutline, shadow, fog, 환경의 sky 와 file) 빈 객체를 적으면 엔진의 처음 값으로 켠다.
// - 빈 자리(isSlot): 모형을 갈아 끼우라고 비워 둔 물체다. fit 을 적으면 모형의 기본 자세를 그 크기로 맞춰 바닥 가운데를 물체의 자리에 놓으므로, 센티미터로 만든 모형도 미터로 만든 모형도 같은 크기로 선다.
// - 프리팹(prefab): 다른 씬 파일의 물체들을 통째로 놓은 물체다. 같은 파일을 몇 번이든 놓고, 저장에는 그 경로만 남아 원본 파일이 바뀌면 모두 따라 바뀐다. (유니티의 프리팹)
//   놓은 자리마다 고치는 것은 그 물체의 자리와 보임, tag, userData 다. 안의 물체는 "놓은 물체/안의 물체" 이름으로 찾아 읽기만 한다. 파일 안의 프리팹도 읽고, 자신을 가리키는 고리는 알리고 막는다.
//   그 파일의 카메라와 빛과 환경 같은 구역은 읽지 않는다. 모형과 텍스처의 경로는 프리팹 파일의 폴더에서 푼다.
// - 나눠 읽기(streaming): 프리팹을 놓은 물체에 적으면 카메라가 loadDistance 안에 들 때 안쪽을 읽고, unloadDistance 밖으로 나가면 모형과 텍스처까지 내려놓는다. 큰 맵을 구역마다 프리팹으로 나눠 놓는 데 쓴다. (언리얼의 레벨 스트리밍, 유니티의 씬 나눠 읽기)
//   거리는 구역 상자(center, size, 물체의 좌표)까지다. 적지 않으면 물체의 자리까지다. 씬을 읽을 때는 그때 가까운 구역까지 다 읽고, 그 뒤로는 update 마다 가까운 것부터 하나씩 프레임을 나눠 읽는다.
//   카메라가 아닌 자리에서 재려면 setStreamingOrigins, 모두 읽어 두려면(편집기, 굽기) setStreamingEnabled(false) 다. 프리팹 안의 프리팹에 적은 것은 보지 않고 바깥 것과 함께 읽는다.
// - 지형(terrain): 높이와 레이어 무게는 지형 파일(TerrainData.writeBytes)에 있고, 레이어의 값과 그림과 재질의 갈래는 씬 파일에 적는다. 물체의 자리는 지형의 첫 점(모서리)이 놓이는 곳이다.
//   지형은 옮기기만 한다. rotation 이나 scale 을 적으면 알리고 막는다. 부모가 돌거나 커도 지형은 부모가 옮긴 자리에 곧게 제 크기로 놓이고, 지형에 딸린 물체도 그 자리에서 셈한다. (유니티의 Terrain 과 같다)
//   땅의 높이는 SceneObject3D.readTerrainHeight, 붓으로 고친 것은 updateTerrainHeights 와 updateTerrainWeights 와 updateTerrainHoles 로 올린다.
// - 뿌리기(foliage): 심은 풀과 나무다. 심은 자리와 종류의 심는 값과 단계의 거리는 뿌리기 파일(FoliageData.writeBytes)에 있고, 종류마다 그릴 것(모형 파일이나 풀 다발과 엇갈린 판, 재질)과 바람과 심는 면은 씬 파일에 적는다.
//   types 와 levels 는 뿌리기 자료의 종류와 단계와 같은 차례다. 지형처럼 옮기기만 한다. 지형에 딸린 물체로 두면 지형과 같은 좌표로 심고 지형을 옮길 때 따라간다.
//   게임이 심고 지운 것은 updateFoliage, 땅을 고친 뒤에는 snapFoliage 로 올린다.
// - 물체에 단 빛(light): 점광(point)이나 스포트라이트(spot)다. 이름과 부모를 물체가 주므로 등불을 든 물체를 옮기면 빛이 따라가고, 숨기면 꺼지고, 프리팹 안에 두면 놓은 자리마다 하나씩 켜진다. (유니티의 Light 컴포넌트)
//   스포트라이트는 물체의 -Z 쪽을 비춘다. (glTF 의 KHR_lights_punctual) 물체의 크기는 빛의 범위를 바꾸지 않는다. 모형이나 도형이 있는 물체에도 단다.
//   light 구역의 pointLights 는 이름도 부모도 없는 월드의 빛이다. 둘을 함께 쓸 수 있고, 걸리는 차례는 pointLights 가 앞이다.
// - 카메라와 반사 프로브의 parent: 물체의 이름을 적으면 그 물체를 따라간다. 카메라의 세 자리는 부모의 좌표로 읽고, 반사 프로브는 옮기기만 한다. (상자는 돌거나 커지지 않는다, 유니티와 같다)
// - 그림 파일: 브라우저가 푸는 꼴(PNG, JPEG, WebP, GIF, BMP)과 TGA, PSD(합쳐 둔 그림), GPU 압축 텍스처(KTX2). 모형에 든 그림도 같다.
// - 저절로 맞추기: 카메라의 fit 은 물체가 화면에 들도록 거리와 보는 곳을 정하고, 그림자는 extent 를 적지 않으면 드리우는 물체를 모두 덮게 맞춘다. 둘 다 클립의 시각에 흔들리지 않는다.
// - 모형 파일: GLB(.glb, .vrm)와 FBX(.fbx, 이진이나 7.0 부터의 글자). FBX 는 파일의 단위와 축을 풀어 미터와 +Y 위로 놓고, 스킨이 없는 메시도 그린다. 바깥 텍스처는 모형 파일에서 본 상대 경로와 모형 옆에서 찾고, 없으면 그것 없이 그리고 getModelWarningList 로 알린다.
// - VRM 의 툰 재질: isMtoonFollowed 를 켜면 모형 파일의 MToon 재질(1.0 과 0.x)로 그린다. 바깥선과 텍스처의 흐름까지 나온다. 물체나 드로어블에 재질을 적은 것은 그 재질이 먼저다. MToon 이 없는 파일이면 켜도 그대로다.
// - 애니메이션: animation 을 적지 않은 모형은 모형 파일의 기본 자세다. 적으면 그 클립이 update 의 시간만큼 나아간다. isLoop 를 false 로 적으면 끝에서 그 자세로 멈춘다. (다시 돌리려면 time 을 0 으로 고친다)
// - 재질: lit, toon, unlit, skin. isMaterialFollowed 를 켜면 모형 파일의 재질(바탕 그림, 노멀 맵, 빛남, 면과 알파)을 이어받고 적은 칸만 덮는다. 빈 자리에 어떤 모형이 와도 제 그림으로 툰이 된다.
//   재질을 적지 않은 모형은 파일의 재질(LitMaterial), 기본 도형은 흰 Lit 이다.
// - 반사 프로브: faceFiles 를 적지 않은 것은 그릴 때 장면을 찍고, 씬을 고치면 다시 찍는다. (클립이 움직인 것만으로는 다시 찍지 않는다, 움직이는 것까지 비추려면 refresh 를 continuous 로)
// - 색 공간: 씬 파일의 colorSpace 로 그린다. (적지 않으면 gamma) 엔진의 색 공간과 다르면 한 번 알린다. (엔진이 그리는 2D 와 다른 3D 는 이 씬의 값 그대로 맞게 나온다)
// - 품질 단계: 엔진이 있으면 파일에 적지 않은 품질 항목(그림자 해상도 같은 것)은 엔진의 품질 단계를 따른다. 어디서나 똑같아야 하는 값은 파일에 적는다. 엔진이 없는 뷰어는 단계가 없어 늘 같다.
// - 컨텍스트를 잃으면 GPU 자원을 놓고, 되살아나면 문서와 파일로 다시 짓는다. (그동안 draw 는 아무것도 하지 않는다)
// - glTF 2.0 과 같은 뜻: 오른손 좌표와 +Y 위, 회전 쿼터니언 [x, y, z, w], 라디안, 선형 색, 세로 시야각, 스포트라이트의 안팎 각, 빛이 나아가는 쪽, Lit 재질의 인자.
//   다른 것: 이름이 겹치지 않아야 하고(부모와 재질을 이름으로 가리킨다), 카메라는 parent 를 적지 않으면 월드 값이며, 바탕색의 알파는 opacity, 직교 카메라의 orthographicHeight 는 ymag 의 두 배다.
//   빛의 세기는 칸델라가 아니라 엔진의 배다. (light.isEnergyNormalized 를 켜면 바탕색을 π 로 나눠 칸델라와 같은 셈이 된다)
//==============================================================================
/**
 * @example <caption>씬 파일 하나를 캔버스에 띄우기</caption>
 * import { Scene3D } from "./vanilla.js";
 * const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
 * document.body.appendChild(canvas);
 * const scene = await Scene3D.loadFromUrl(canvas.getContext("webgl2"), "tools/sceneviewer/scenes/toon.scene3d.json");
 * let previousTime = performance.now();
 * const drawFrame = (currentTime) => {
 * 	scene.update(Math.max(0, currentTime - previousTime) / 1000);
 * 	previousTime = currentTime;
 * 	scene.draw();
 * 	requestAnimationFrame(drawFrame);
 * };
 * requestAnimationFrame(drawFrame);
 */
/**
 * @example <caption>코드로 씬을 지어 글로 저장하기</caption>
 * import { Scene3D, SceneSection3D } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const scene = new Scene3D(webGL2RenderingContext, { name: "One Ball" });
 * scene.setCameraSettings("main", { eyePosition: [0, 1.5, 4], targetPosition: [0, 0.5, 0], fieldOfView: 0.7 });
 * scene.setSettings(SceneSection3D.shadow, { resolution: 1024, strength: 0.8 });
 * await scene.setMaterialSettings("ball", { type: "toon", tintColor: [0.95, 0.6, 0.4, 1] });
 * await scene.addObject({ name: "ground", mesh: { type: "plane", width: 6, depth: 6 }, drawOptions: { castsShadow: false } });
 * await scene.addObject({ name: "ball", mesh: { type: "sphere", radius: 0.5 }, position: [0, 0.5, 0], material: "ball" });
 * scene.draw();
 * const jsonText = scene.toJsonText();
 * const copy = await Scene3D.createFromFiles(webGL2RenderingContext, jsonText, async (path) => {
 * 	throw new Error("no file is needed: " + path);
 * });
 * if (copy.toJsonText() !== jsonText) {
 * 	throw new Error("the text should survive a round trip");
 * }
 * copy.destroy();
 * scene.destroy();
 */
export class Scene3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { string } */ #colorSpace;
	/** @private @type { object } */ #data; // 씬 문서. (하나뿐인 원본)
	/** @private @type { Function | null } */ #readFile; // async (경로) → Uint8Array.
	/** @private @type { Map<string, Uint8Array> } */ #givenFileTable; // setFileBytes 로 받은 파일. (경로 → 바이트)
	/** @private @type { Map<string, number> } */ #fileRevisionTable; // 파일을 다시 받을 때마다 오르는 번호. (경로 → 번호, 같은 경로의 새 파일을 앞의 것과 가른다)
	/** @private @type { Map<string, Promise<Uint8Array>> } */ #fetchedFileTable; // 씬을 지을 때 한꺼번에 읽기 시작한 파일.
	/** @private @type { ToonRenderer | null } */ #renderer;
	/** @private @type { DrawQueue3D } */ #queue;
	/** @private @type { Camera3D } */ #camera; // 마지막 그리기의 카메라.
	/** @private @type { PostProcessStack | null } */ #postProcess;
	/** @private @type { object | null } */ #appliedPostProcess; // 지금 후처리에 건 구역의 값.
	/** @private @type { object | null } */ #colorLookupFile; // 읽은 색 표. ({ key, lookup })
	/** @private @type { WebGLTexture | null } */ #colorLookupTexture;
	/** @private @type { ScreenOutline | null } */ #screenOutline;
	/** @private @type { object | null } */ #appliedScreenOutline;
	/** @private @type { ShadowMap | null } */ #shadowMap;
	/** @private @type { object | null } */ #appliedShadow;
	/** @private @type { ShadowAtlas | null } */ #shadowAtlas;
	/** @private @type { object | null } */ #appliedShadowAtlas;
	/** @private @type { EnvironmentMap | null } */ #environmentMap;
	/** @private @type { string } */ #environmentKey; // 지금 환경맵을 지은 원본. (파일 이름과 해상도)
	/** @private @type { object | null } */ #rampTextureEntry; // 툰 램프 텍스처. (텍스처 표의 칸)
	/** @private @type { LightmapBake | null } */ #lightmapBake;
	/** @private @type { LightProbeGroup | null } */ #lightProbes;
	/** @private @type { ReflectionProbeGroup | null } */ #reflectionProbes;
	/** @private @type { number } */ #reflectionProbeResolution; // 반사 프로브 무리를 지은 큐브의 한 변. (0 이면 품질 항목을 따른다)
	/** @private @type { boolean } */ #isProbeDirty; // 빛이나 물체가 바뀌어 반사 프로브를 다시 찍을지. (저장했다 다시 읽은 화면과 같게)
	/** @private @type { Map<string, object> } */ #textureTable; // 열쇠 → { key, texture, count }.
	/** @private @type { Map<string, object> } */ #materialTable; // 이름 → { settings, textures, textureEntryList, shared, variantTable }.
	/** @private @type { Array<object> } */ #retiredTextureEntryList; // 갈아 끼운 재질이 쥐던 텍스처의 칸. (앞의 재질로 그리는 물체가 남아 있을 수 있어 일의 줄이 비면 놓는다)
	/** @private @type { Map<string, ToonMaterial> } */ #toonMaterialTable; // 나눠 쓰는 툰 재질.
	/** @private @type { Map<string, object> } */ #modelTable; // 원본 열쇠 → { key, file, source, json, bytes, imageBytesList (FBX 의 그림, GLB 면 null), warningList, count, restBounds, restModel (기본 자세로 서 있는 물체가 같이 쓰는 인스턴스), motionBoundsTable, imageTextureTable, mtoonSet (MToon 재질로 읽은 VRM, 아니면 null) }.
	/** @private @type { Map<string, object> } */ #fieldDataTable; // 지형과 뿌리기 파일의 열쇠 → { key, file, data, count, isEdited }. (GPU 자원이 없어 컨텍스트를 잃어도 남는다, 고친 것은 물체를 빼도 남는다)
	/** @private @type { Map<string, object> } */ #meshTable; // 원본 열쇠 → { key, mesh, restBounds, count }. (같은 값의 기본 도형은 하나만 올려 나눠 쓴다)
	/** @private @type { Map<string, object> } */ #meshMaterialTable; // 재질을 적지 않은 기본 도형의 흰 Lit. (하나)
	/** @private @type { Set<object> } */ #loadingSourceSet; // 지었지만 아직 물체에 걸지 않은 원본. (읽는 사이 지우거나 컨텍스트를 잃으면 여기서 놓는다)
	/** @private @type { Array<object> } */ #recordList; // 물체의 지금 상태. (문서의 objects 차례, 물체의 값은 여기 것이 원본이다)
	/** @private @type { Map<string, object> } */ #recordTable; // 이름 → 물체의 상태.
	/** @private @type { number } */ #recordSerial; // 물체의 상태를 지을 때마다 오르는 번호.
	/** @private @type { Set<object> } */ #heldObjectSet; // 파일을 읽지 못하면 되돌릴 물체의 앞 값. (그 사이 바꾼 이름이 따라 바뀐다)
	/** @private @type { Set<object> } */ #heldMaterialSet; // 파일을 읽지 못하면 되돌릴 재질의 값.
	/** @private @type { Map<string, object> } */ #prefabTable; // 프리팹 파일의 경로 → { file, materials, objects }. (GPU 자원이 없어 컨텍스트를 잃어도 남는다)
	/** @private @type { Map<string, object> } */ #prefabMaterialTable; // "파일#이름" → 프리팹 재질의 값.
	/** @private @type { Array<Array<number>> | null } */ #streamingOriginList; // 나눠 읽기의 거리를 재는 자리. (null 이면 카메라의 눈)
	/** @private @type { boolean } */ #isStreamingEnabled;
	/** @private @type { number } */ #streamingBudget; // 나눠 읽기가 한 프레임에 쓰는 시간. (밀리초)
	/** @private @type { number } */ #streamingSliceTime; // 이번 프레임의 몫을 쓰기 시작한 시각. (0 이면 나누지 않는다)
	/** @private @type { number } */ #streamingTaskCount; // 줄에 선 나눠 읽기. (다 읽었는지를 볼 때 세지 않는다)
	/** @private @type { Set<string> } */ #stalePrefabFileSet; // 다시 읽으라고 한 프리팹 파일. (컨텍스트를 잃어 못 읽었으면 다시 지을 때 읽는다)
	/** @private @type { boolean } */ #isObjectListDirty; // 물체의 값을 문서의 objects 로 옮길지. (저장할 때 한 번에 옮긴다)
	/** @private @type { boolean } */ #isLayoutDirty; // 월드 행렬과 경계를 다시 셈할지. (바뀐 물체는 상태의 isLayoutDirty 가 켜진다)
	/** @private @type { Array<object> } */ #objectLightList; // 물체에 단 빛의 월드 값. (장면 빛에 걸어 둔 것)
	/** @private @type { Array<{ settings: object, probe: ReflectionProbe }> } */ #attachedProbeList; // 물체에 달린 반사 프로브. (물체가 움직이면 자리를 옮긴다)
	/** @private @type { number } */ #layoutSerial; // 월드 행렬을 다시 셈할 때마다 오르는 번호.
	/** @private @type { object | null } */ #casterBounds;
	/** @private @type { object | null } */ #sceneBounds;
	/** @private @type { number } */ #elapsedTime; // 셰이더 시간 애니메이션의 시각.
	/** @private @type { Set<ToonView3D> } */ #viewSet; // 붙인 노드 뷰.
	/** @private @type { Promise<void> } */ #taskPromise; // 파일을 읽는 고침의 줄 끝.
	/** @private @type { number } */ #pendingTaskCount;
	/** @private @type { number } */ #resourceSerial; // GPU 자원을 새로 짓기 시작할 때마다 오르는 번호. (앞 번호로 읽던 일은 버린다)
	/** @private @type { boolean } */ #isDestroyed;
	/** @private @type { boolean } */ #isContextLost;
	/** @private @type { Function } */ #contextLostListener;
	/** @private @type { Function } */ #contextRestoredListener;

	//==============================================================================
	// 생성. (빈 씬, 파일에서 읽으려면 loadFromUrl 이나 createFromFiles)
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 그릴 렌더링 컨텍스트.
	 * @param { object } [options] - { name (씬의 이름), colorSpace (ColorSpace, 기본은 엔진의 색 공간, 엔진이 없으면 gamma), readFile (async (경로) → Uint8Array, 모형과 텍스처를 읽을 함수) }
	 */
	constructor(webGL2RenderingContext, options = {}) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#colorSpace = options.colorSpace !== undefined ? readColorSpace(options.colorSpace) : readEngineColorSpace();
		this.#data = { kind: SCENE3D_KIND, version: SCENE3D_VERSION, name: options.name !== undefined ? options.name : "", colorSpace: this.#colorSpace };
		this.#readFile = options.readFile !== undefined ? options.readFile : null;
		this.#givenFileTable = new System.Map();
		this.#fileRevisionTable = new System.Map();
		this.#fetchedFileTable = new System.Map();
		this.#queue = new DrawQueue3D();
		this.#camera = new Camera3D();
		this.#recordList = [];
		this.#recordTable = new System.Map();
		this.#recordSerial = 0;
		this.#heldObjectSet = new System.Set();
		this.#heldMaterialSet = new System.Set();
		this.#prefabTable = new System.Map();
		this.#prefabMaterialTable = new System.Map();
		this.#stalePrefabFileSet = new System.Set();
		this.#streamingOriginList = null;
		this.#isStreamingEnabled = true;
		this.#streamingBudget = DEFAULT_STREAMING_BUDGET;
		this.#streamingSliceTime = 0;
		this.#streamingTaskCount = 0;
		this.#fieldDataTable = new System.Map();
		this.#isObjectListDirty = false;
		this.#objectLightList = [];
		this.#layoutSerial = 0;
		this.#elapsedTime = 0;
		this.#viewSet = new System.Set();
		this.#taskPromise = System.Promise.resolve();
		this.#pendingTaskCount = 0;
		this.#resourceSerial = 0;
		this.#isDestroyed = false;
		this.#isContextLost = false;
		this.#clearResourceFields();
		this.#createRenderer();
		this.#contextLostListener = (event) => {
			event.preventDefault();
			this.#isContextLost = true;
			this.#releaseResources();
		};
		this.#contextRestoredListener = () => {
			this.#restoreResources();
		};
		const canvas = webGL2RenderingContext.canvas;
		if (canvas !== undefined && canvas !== null && typeof canvas.addEventListener === "function") {
			canvas.addEventListener("webglcontextlost", this.#contextLostListener);
			canvas.addEventListener("webglcontextrestored", this.#contextRestoredListener);
		}
	}

	//==============================================================================
	// 주소에서 읽기. (정적, 모형과 텍스처의 주소는 씬 파일의 주소에서 푼다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 그릴 렌더링 컨텍스트.
	 * @param { string } url - .scene3d.json 의 주소.
	 * @returns { Promise<Scene3D> } 모형과 텍스처까지 다 읽은 씬. (받지 못하거나 꼴이 틀리면 거절된다)
	 * @example <caption>주소에서 읽어 한 프레임 그리기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	 * const scene = await Scene3D.loadFromUrl(canvas.getContext("webgl2"), "tools/sceneviewer/scenes/realistic.scene3d.json");
	 * scene.draw();
	 * console.log(scene.getName(), scene.getObjectNameList());
	 * scene.destroy();
	 */
	static async loadFromUrl(webGL2RenderingContext, url) {
		const sceneUrl = new System.URL(url, System.document !== undefined ? System.document.baseURI : System.location.href).href;
		const readUrl = async (fileUrl) => {
			const response = await System.fetch(fileUrl);
			if (!isResponseSuccess(response, fileUrl)) {
				throw new SceneError3D("fileUnreadable", `Scene3D: 파일을 받지 못했다. (${fileUrl}, ${response.status})`, { pathList: [fileUrl] });
			}
			return new System.Uint8Array(await response.arrayBuffer());
		};
		const jsonText = new System.TextDecoder().decode(await readUrl(sceneUrl));
		return Scene3D.createFromFiles(webGL2RenderingContext, jsonText, (path) => readUrl(readSceneFileUrl(sceneUrl, path)));
	}

	//==============================================================================
	// 글과 파일 읽는 함수로 짓기. (정적, 묶음에 담은 파일이나 끌어다 놓은 파일)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 그릴 렌더링 컨텍스트.
	 * @param { string } jsonText - .scene3d.json 의 글.
	 * @param { Function } readFile - async (씬 파일의 폴더에서 본 경로) → Uint8Array. ("textures/skin.png" 처럼 "." 과 ".." 을 푼 경로)
	 * @returns { Promise<Scene3D> } 모형과 텍스처까지 다 읽은 씬. (꼴이 틀리거나 파일을 읽지 못하면 거절된다)
	 * @example <caption>끌어다 놓은 파일 목록에서 읽기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const fileTable = new Map([["ball.scene3d.json", new Blob(['{ "kind": "scene3d", "version": 1, "objects": [{ "name": "ball", "mesh": { "type": "sphere" } }] }'])]]);
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const scene = await Scene3D.createFromFiles(webGL2RenderingContext, await fileTable.get("ball.scene3d.json").text(), async (path) => new Uint8Array(await fileTable.get(path).arrayBuffer()));
	 * if (scene.findObject("ball") === null) {
	 * 	throw new Error("the ball is missing");
	 * }
	 * scene.destroy();
	 */
	static async createFromFiles(webGL2RenderingContext, jsonText, readFile) {
		const data = parseSceneText(jsonText);
		const colorSpace = isGiven(data.colorSpace) ? data.colorSpace : ColorSpace.gamma;
		const engine = System.vanillaEngine;
		if (engine !== undefined && engine !== null && readEngineColorSpace() !== colorSpace) {
			System.console.warn(`Scene3D: 씬 파일의 색 공간(${colorSpace})이 엔진의 색 공간(${readEngineColorSpace()})과 다릅니다. 이 씬은 씬 파일의 색 공간으로 그립니다.`);
		}
		const scene = new Scene3D(webGL2RenderingContext, { colorSpace: colorSpace, readFile: readFile });
		scene.#data = data;
		scene.#recordList = scene.#readList("objects").map((object) => scene.#createRecord(object));
		scene.#recordTable = new System.Map(scene.#recordList.map((record) => [record.data.name, record]));
		try {
			await scene.#enqueue((serial) => scene.#buildResources(serial, false));
		}
		catch (error) {
			scene.destroy();
			throw error;
		}
		return scene;
	}

	//==============================================================================
	// 지우기. (렌더러와 모형과 텍스처까지 이 씬이 지은 GPU 자원을 모두 놓는다, 읽던 파일은 버린다)
	//==============================================================================
	destroy() {
		if (this.#isDestroyed) {
			return;
		}
		this.#isDestroyed = true;
		for (const view of System.Array.from(this.#viewSet)) {
			this.detachFromView(view);
		}
		this.#releaseResources();
		for (const record of this.#recordList) {
			record.isRemoved = true;
		}
		const canvas = this.#webGL2RenderingContext.canvas;
		if (canvas !== undefined && canvas !== null && typeof canvas.removeEventListener === "function") {
			canvas.removeEventListener("webglcontextlost", this.#contextLostListener);
			canvas.removeEventListener("webglcontextrestored", this.#contextRestoredListener);
		}
		this.#recordList = [];
		this.#recordTable.clear();
		this.#givenFileTable.clear();
		this.#fieldDataTable.clear();
		super.destroy();
	}

	//==============================================================================
	// 지금 상태를 글로 저장. (.scene3d.json, 돌아가는 클립은 지금 시각까지)
	// - 읽은 파일의 칸 차례와 모르는 칸을 그대로 지켜, 고친 곳만 달라진다. 고친 것이 없으면 몇 번을 저장해도 바이트까지 같다.
	//==============================================================================
	/**
	 * @returns { string } 탭으로 들여쓴 JSON 글.
	 */
	toJsonText() {
		for (const record of this.#recordList) {
			this.#writeAnimationTime(record);
		}
		if (this.#isObjectListDirty) {
			this.#data.objects = this.#recordList.filter((record) => record.root === null).map((record) => record.data);
			this.#isObjectListDirty = false;
		}
		return writeSceneText(this.#data);
	}

	//==============================================================================
	// 파일을 다 읽었는지. (읽는 중이거나 컨텍스트를 되살리는 중이면 false)
	//==============================================================================
	/**
	 * @returns { boolean } 문서대로 다 지었으면 true.
	 */
	isReady() {
		return !this.#isDestroyed && !this.#isContextLost && this.#pendingTaskCount === this.#streamingTaskCount;
	}

	//==============================================================================
	// 다 읽을 때까지 기다리기. (읽지 못한 고침이 있어도 풀린다, 그 오류는 그 고침의 프로미스가 알린다)
	//==============================================================================
	/**
	 * @returns { Promise<void> } 지금까지 맡긴 고침이 끝나면 풀린다.
	 */
	async waitUntilReady() {
		while (this.#pendingTaskCount > this.#streamingTaskCount && !this.#isDestroyed) {
			await this.#taskPromise;
		}
	}

	//==============================================================================
	// 나눠 읽기의 거리를 재는 자리 정하기. (물체의 streaming, 기본은 지금 카메라의 눈)
	// - 여럿이면 그 가운데 가까운 것으로 잰다. (화면을 나눠 하는 두 사람, 순간 이동할 곳을 미리 읽기)
	//==============================================================================
	/**
	 * @param { Array<Vector3> | null } positionList - 월드 자리들. (null 이면 카메라의 눈으로 돌아간다)
	 * @example <caption>순간 이동할 곳을 미리 읽고 옮겨 가기</caption>
	 * import { Scene3D, Vector3 } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setFileBytes("tower.scene3d.json", new TextEncoder().encode('{ "kind": "scene3d", "version": 1, "objects": [{ "name": "wall", "mesh": { "type": "box" } }] }'));
	 * const tower = await scene.addObject({ name: "tower", prefab: "tower.scene3d.json", position: [500, 0, 0], streaming: { loadDistance: 40 } });
	 * if (tower.isStreamedIn()) {
	 * 	throw new Error("the tower is far away");
	 * }
	 * scene.setStreamingOrigins([scene.getCamera().getEyePosition(), Vector3.create(500, 0, 0)]);
	 * scene.update(0);
	 * await scene.waitUntilStreamed();
	 * if (!tower.isStreamedIn() || scene.findObject("tower/wall") === null) {
	 * 	throw new Error("the tower should be loaded");
	 * }
	 * scene.destroy();
	 */
	setStreamingOrigins(positionList) {
		this.#streamingOriginList = positionList !== null ? positionList.map((position) => position.toArray()) : null;
	}

	//==============================================================================
	// 나눠 읽기의 거리를 재는 자리 반환.
	//==============================================================================
	/**
	 * @returns { Array<Vector3> | null } 정한 자리들. (정하지 않아 카메라의 눈으로 재면 null)
	 */
	getStreamingOrigins() {
		return this.#streamingOriginList !== null ? this.#streamingOriginList.map((position) => Vector3.from(position)) : null;
	}

	//==============================================================================
	// 나눠 읽기를 켜고 끄기. (끄면 다음 update 부터 멀리 있는 것까지 모두 읽어 둔다, 편집기와 길 찾기와 라이트맵 굽기)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 거리에 따라 읽고 내려놓을지. (기본 true)
	 */
	setStreamingEnabled(isEnabled) {
		this.#isStreamingEnabled = isEnabled;
	}

	//==============================================================================
	// 나눠 읽기를 켰는지.
	//==============================================================================
	/**
	 * @returns { boolean } 켰으면 true.
	 */
	isStreamingEnabled() {
		return this.#isStreamingEnabled;
	}

	//==============================================================================
	// 나눠 읽기가 한 프레임에 쓸 시간 정하기. (물체 사이에서 나눈다, 모형 하나를 푸는 일은 나누지 못한다)
	//==============================================================================
	/**
	 * @param { number } milliseconds - 밀리초. (기본 4)
	 */
	setStreamingBudget(milliseconds) {
		this.#streamingBudget = milliseconds;
	}

	//==============================================================================
	// 나눠 읽기가 한 프레임에 쓸 시간 반환.
	//==============================================================================
	/**
	 * @returns { number } 밀리초.
	 */
	getStreamingBudget() {
		return this.#streamingBudget;
	}

	//==============================================================================
	// 지금 자리에서 읽을 구역을 다 읽었는지. (읽지 못한 구역은 알리고 센다)
	//==============================================================================
	/**
	 * @returns { boolean } 읽거나 내려놓을 것이 남지 않았으면 true.
	 */
	isStreamed() {
		return this.isReady() && this.#streamingTaskCount === 0 && this.#listStreamingChanges().length === 0;
	}

	//==============================================================================
	// 지금 자리에서 읽을 구역을 다 읽을 때까지 기다리기. (순간 이동한 뒤의 가림막, 부르는 동안 update 를 부르지 않아도 된다)
	//==============================================================================
	/**
	 * @returns { Promise<void> } 다 읽으면 풀린다. (읽지 못한 구역은 콘솔에 알리고 넘어간다)
	 */
	async waitUntilStreamed() {
		while (!this.#isDestroyed && !this.#isContextLost && !this.isStreamed()) {
			this.#updateStreaming();
			await this.#taskPromise;
		}
	}

	//==============================================================================
	// 이름 반환.
	//==============================================================================
	/**
	 * @returns { string } 씬의 이름. (적지 않았으면 빈 글)
	 */
	getName() {
		return isGiven(this.#data.name) ? this.#data.name : "";
	}

	//==============================================================================
	// 이름 설정.
	//==============================================================================
	/**
	 * @param { string } name - 씬의 이름.
	 */
	setName(name) {
		this.#data.name = name;
	}

	//==============================================================================
	// 색 공간 반환. (읽거나 지을 때 정하고 바뀌지 않는다)
	//==============================================================================
	/**
	 * @returns { string } ColorSpace.
	 */
	getColorSpace() {
		return this.#colorSpace;
	}

	//==============================================================================
	// 이미 받은 파일 넣기. (그 경로를 읽을 때 읽는 함수 대신 이것을 쓴다, 끌어다 놓은 모형과 텍스처)
	// - 이미 걸린 모형과 텍스처는 그대로 두고, 다음에 그 경로를 걸 때(SceneObject3D.setModel, setMaterialSettings, setSettings)부터 새 파일을 쓴다.
	//==============================================================================
	/**
	 * @param { string } path - 씬 파일의 폴더에서 본 경로.
	 * @param { Uint8Array | ArrayBuffer | null } bytes - 파일의 바이트. (null 이면 뺀다)
	 */
	setFileBytes(path, bytes) {
		const key = joinScenePath("", path);
		const nextBytes = bytes !== null ? readFileBytes(bytes, key) : undefined;
		if (this.#givenFileTable.get(key) === nextBytes) {
			return;
		}
		this.#fileRevisionTable.set(key, this.#readFileRevision(key) + 1);
		for (const dataEntry of System.Array.from(this.#fieldDataTable.values())) {
			if (dataEntry.count <= 0 && joinScenePath("", dataEntry.file) === key) {
				this.#fieldDataTable.delete(dataEntry.key); // 붓으로 고쳐 남겨 둔 앞 파일의 자료.
			}
		}
		if (nextBytes === undefined) {
			this.#givenFileTable.delete(key);
			return;
		}
		this.#givenFileTable.set(key, nextBytes);
	}

	//==============================================================================
	// 구역의 값 반환. (씬 파일의 칸 이름 그대로, 사본)
	//==============================================================================
	/**
	 * @param { string } section - SceneSection3D.
	 * @returns { object | string | Array<object> | null } 적은 칸. (구역을 적지 않았으면 null, lightmap 과 lightProbes 는 경로, reflectionProbes 는 목록)
	 */
	getSettings(section) {
		const value = this.#data[section];
		return isGiven(value) ? cloneSceneValue(value) : null;
	}

	//==============================================================================
	// 구역의 값 고치기. (준 칸만, null 인 칸은 지워 처음 값으로, 값 자체가 null 이면 구역을 지운다)
	// - 파일을 읽지 않는 값은 다음 그리기에 바로 걸린다. 환경 그림, 램프 텍스처, 색 표, 구운 것은 읽은 뒤에 걸린다.
	// - 후처리, 바깥선, 그림자는 isEnabled 로 값을 둔 채 끈다. 안쪽 객체(bloom 같은 것)도 준 칸만 고친다. 목록(pointLights 같은 것)은 통째로 바꾼다.
	//==============================================================================
	/**
	 * @param { string } section - SceneSection3D.
	 * @param { object | string | Array<object> | null } values - 고칠 칸. (씬 파일의 칸 이름)
	 * @returns { Promise<void> } 다 걸리면 풀린다. (모르는 구역이거나 꼴이 틀리면 바로 던지고, 파일을 읽지 못하면 앞의 값으로 돌리고 거절된다)
	 * @example <caption>노을로 바꾸고 블룸만 세게</caption>
	 * import { Scene3D, SceneSection3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setSettings(SceneSection3D.light, { sunDirection: [-0.9, -0.12, -0.3], sunColor: [1.2, 0.7, 0.4] });
	 * scene.setSettings(SceneSection3D.environment, { sky: {}, isSkyVisible: true });
	 * scene.setSettings(SceneSection3D.postProcess, { sampleCount: 4, bloom: { strength: 0.9 } });
	 * scene.setSettings(SceneSection3D.postProcess, { bloom: { thresholdStart: 1.2 } });
	 * if (scene.getSettings(SceneSection3D.postProcess).bloom.strength !== 0.9) {
	 * 	throw new Error("the strength should stay");
	 * }
	 * scene.draw();
	 * scene.destroy();
	 */
	setSettings(section, values) {
		if (!System.Object.values(SceneSection3D).includes(section)) {
			throw new System.Error(`Scene3D: 모르는 구역이다. (${section})`);
		}
		const previousValue = this.#data[section];
		let nextValue = undefined;
		if (values !== null) {
			nextValue = typeof values === "object" && !System.Array.isArray(values) ? mergeSceneRecord(previousValue, values) : cloneSceneValue(values);
		}
		checkSceneSection(section, nextValue);
		if (section === SceneSection3D.reflectionProbes) {
			checkSceneAttachments(nextValue, section, (name) => this.#isParentName(name));
		}
		this.#writeDataValue(section, nextValue);
		this.#applySection(section);
		if (!this.#isSectionLoadNeeded(section)) {
			return System.Promise.resolve();
		}
		return this.#enqueue(async (serial) => {
			try {
				await this.#loadSection(section, serial);
			}
			catch (error) {
				if (error !== STALE_TASK && isSameSceneValue(this.#data[section], nextValue)) {
					this.#writeDataValue(section, previousValue);
					this.#applySection(section);
				}
				throw error;
			}
		});
	}

	//==============================================================================
	// 씬 파일에서 본 경로의 파일 바이트 읽기. (setFileBytes 로 준 것, 읽는 함수의 차례, 구운 길 찾기 메시 같은 딸린 파일)
	//==============================================================================
	/**
	 * @param { string } path - 씬 파일의 폴더에서 본 경로.
	 * @returns { Promise<Uint8Array> } 바이트. (읽지 못하면 거절된다)
	 * @example <caption>준 파일을 다시 읽기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setFileBytes("maps/room.navigation", new Uint8Array([1, 2, 3]));
	 * const bytes = await scene.readFileBytes("maps/room.navigation");
	 * if (bytes.length !== 3) {
	 * 	throw new Error("the bytes should come back");
	 * }
	 * scene.destroy();
	 */
	async readFileBytes(path) {
		return this.#readBytes(path);
	}

	//==============================================================================
	// 길 찾기의 값 반환. (씬 파일의 navigation, 구운 파일과 굽는 설정과 구역, 사본)
	//==============================================================================
	/**
	 * @returns { object | null } 적은 칸. (적지 않았으면 null)
	 */
	getNavigationSettings() {
		const value = this.#data.navigation;
		return isGiven(value) ? cloneSceneValue(value) : null;
	}

	//==============================================================================
	// 길 찾기의 값 고치기. (준 칸만, null 인 칸은 지워 처음 값으로, 값 자체가 null 이면 모두 지운다)
	// - 화면에는 걸리지 않는다. 굽고 읽는 것은 SceneNavigation3D 가 한다.
	//==============================================================================
	/**
	 * @param { object | null } values - 고칠 칸. (file, agentRadius, agentHeight, stepHeight, slopeLimit, cellSize, tileSize, areas 같은 씬 파일의 칸 이름)
	 * @example <caption>작은 캐릭터와 물 구역</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setNavigationSettings({ agentRadius: 0.3, agentHeight: 1.2, areas: [{ index: 2, name: "water", cost: 4 }] });
	 * scene.setNavigationSettings({ agentHeight: null });
	 * if (scene.getNavigationSettings().agentHeight !== undefined) {
	 * 	throw new Error("the height should be back to its default");
	 * }
	 * scene.destroy();
	 */
	setNavigationSettings(values) {
		const nextValue = values !== null ? mergeSceneRecord(this.#data.navigation, values) : undefined;
		checkSceneNavigation(nextValue);
		this.#writeDataValue("navigation", nextValue);
	}

	//==============================================================================
	// 라이트맵 굽기의 값 반환. (씬 파일의 lightBaking, 사본)
	//==============================================================================
	/**
	 * @returns { object | null } 적은 칸. (적지 않았으면 null)
	 */
	getLightBakingSettings() {
		const value = this.#data.lightBaking;
		return isGiven(value) ? cloneSceneValue(value) : null;
	}

	//==============================================================================
	// 라이트맵 굽기의 값 고치기. (준 칸만, null 인 칸은 지워 처음 값으로, 값 자체가 null 이면 모두 지운다)
	// - 화면에는 걸리지 않는다. createLightBakeScene 이 읽는다.
	//==============================================================================
	/**
	 * @param { object | null } values - 고칠 칸. (texelsPerUnit, maximumSize, padding, sampleCount, bounceCount, seed, isDenoised, isDirectional, probeSampleCount, sunAngularRadius, pointLightRadius, lightProbes { minimum, maximum, spacing, blockedThreshold })
	 */
	setLightBakingSettings(values) {
		const nextValue = values !== null ? mergeSceneRecord(this.#data.lightBaking, values) : undefined;
		checkSceneLightBaking(nextValue);
		this.#writeDataValue("lightBaking", nextValue);
	}

	//==============================================================================
	// 이 씬을 구울 장면으로 옮기기. (유니티의 Contribute GI 물체와 Lighting 창 자리)
	// - lightBaking.isStatic 을 켠 물체만 든다. 적지 않은 물체는 부모를 따르고, 프리팹 안의 물체는 놓은 물체까지 거슬러 본다. 보이지 않는 물체와 뿌리기는 들지 않는다.
	// - 도형과 뼈대 없는 .glb 모형이 라이트맵을 받는다. 뼈대나 모프가 있는 모형과 FBX 모형과 지형은 빛을 막고 튕기기만 한다. drawableMaterials 는 보지 않고 모형 하나에 재질 하나(material)나 파일의 재질을 쓴다.
	// - 낸 글은 씬 파일 옆에 두고 굽는다. (안의 파일은 씬 파일에서 본 자리다) 구운 폴더의 lightmap.json 을 씬의 lightmap 에 적으면 걸린다.
	// - 파일을 다 읽은 뒤에 부른다. (waitUntilReady, 나눠 읽는 씬이면 setStreamingEnabled(false) 와 waitUntilStreamed)
	//==============================================================================
	/**
	 * @returns { LightBakeScene } 물체와 빛과 설정을 넣은 장면. (toJsonText 의 글을 tools/lightbaker.mjs 에 준다)
	 * @example <caption>바닥과 기둥을 구울 자료로 쓰기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setLightBakingSettings({ texelsPerUnit: 8, sampleCount: 64 });
	 * await scene.addObjectList([
	 * 	{ name: "room", lightBaking: { isStatic: true } },
	 * 	{ name: "floor", parent: "room", mesh: { type: "box", width: 8, height: 0.2, depth: 8 } },
	 * 	{ name: "pillar", parent: "room", mesh: { type: "cylinder" }, position: [0, 1, 0] },
	 * 	{ name: "ball", mesh: { type: "sphere" } },
	 * ]);
	 * const description = JSON.parse(scene.createLightBakeScene().toJsonText());
	 * if (description.objects.map((object) => object.name).join() !== "floor,pillar" || description.settings.sampleCount !== 64) {
	 * 	throw new Error("only the static objects should be baked");
	 * }
	 * scene.destroy();
	 */
	createLightBakeScene() {
		if (!this.isReady() || !this.isStreamed()) {
			throw new SceneError3D("sceneNotReady", "Scene3D: 아직 읽는 중이라 구울 장면을 지을 수 없다. (waitUntilReady 를 기다리고, 나눠 읽는 씬이면 setStreamingEnabled(false) 와 waitUntilStreamed 로 모두 읽는다)");
		}
		this.refreshLayout();
		const staticTable = new System.Map();
		const isStatic = (record) => {
			if (!staticTable.has(record)) {
				const value = isGiven(record.data.lightBaking) ? record.data.lightBaking.isStatic : undefined;
				const parentRecord = isGiven(record.data.parent) ? this.#findRecord(record.data.parent) : null;
				staticTable.set(record, isGiven(value) ? value : parentRecord !== null && isStatic(parentRecord));
			}
			return staticTable.get(record);
		};
		const entryList = this.#recordList.filter((record) => record.isShown && (record.mesh !== null || record.model !== null || record.terrain !== null) && isStatic(record)).map((record) => ({
			lightmapName: readLightmapName(record.data), name: record.data.name, data: record.data, matrix: record.modelMatrix,
			options: record.model !== null && record.drawableOptionsList.length > 0 ? record.drawableOptionsList[0].options : record.options,
			model: record.model !== null ? this.#readRestModel(record.modelEntry) : null, terrainData: record.terrain !== null ? record.terrain.getDataEntry().data : null,
			lightBaking: isGiven(record.data.lightBaking) ? record.data.lightBaking : EMPTY_RECORD,
		}));
		const bakeScene = createSceneLightBake(entryList, isGiven(this.#data.materials) ? this.#data.materials : []);
		const { sunAngularRadius, pointLightRadius, lightProbes, ...settings } = isGiven(this.#data.lightBaking) ? this.#data.lightBaking : EMPTY_RECORD;
		const lightSet = this.#renderer.getLightSet();
		const lightEnvironment = lightSet.getLightEnvironment();
		bakeScene.setLightEnvironment(lightEnvironment, { sunAngularRadius: isGiven(sunAngularRadius) ? sunAngularRadius : 0, pointLightRadius: isGiven(pointLightRadius) ? pointLightRadius : 0 });
		const environmentFile = isGiven(this.#data.environment) ? this.#data.environment.file : undefined;
		if (isGiven(environmentFile) && /\.hdr$/i.test(environmentFile) && !isAbsolutePath(environmentFile) && lightEnvironment.getEnvironmentMap() !== null) {
			bakeScene.setEnvironmentFile(joinScenePath("", environmentFile), lightEnvironment.getEnvironmentRotation(), lightEnvironment.getEnvironmentExposure());
		}
		bakeScene.setEnergyNormalized(lightSet.getLightModel().isEnergyNormalized);
		bakeScene.setSettings(System.Object.fromEntries(System.Object.entries(settings).filter(([name, value]) => isGiven(value))));
		bakeScene.setLightProbes(isGiven(lightProbes) ? { minimum: lightProbes.minimum, maximum: lightProbes.maximum, spacing: lightProbes.spacing, ...(isGiven(lightProbes.blockedThreshold) ? { blockedThreshold: lightProbes.blockedThreshold } : {}) } : null);
		return bakeScene;
	}

	//==============================================================================
	// 카메라 이름 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<string> } 이름. (문서의 차례)
	 */
	getCameraNameList() {
		return this.#readList("cameras").map((camera) => camera.name);
	}

	//==============================================================================
	// 지금 카메라의 이름 반환.
	//==============================================================================
	/**
	 * @returns { string | null } 이름. (고르지 않았으면 첫 카메라, 카메라가 없으면 null)
	 */
	getActiveCameraName() {
		const camera = this.#readActiveCamera();
		return camera !== null ? camera.name : null;
	}

	//==============================================================================
	// 지금 카메라 고르기.
	//==============================================================================
	/**
	 * @param { string } name - 카메라의 이름. (없으면 던진다)
	 */
	setActiveCamera(name) {
		if (!this.getCameraNameList().includes(name)) {
			throw new SceneError3D("cameraMissing", `Scene3D: 카메라 "${name}" 이(가) 없다.`, { nameList: [name] });
		}
		this.#data.activeCamera = name;
	}

	//==============================================================================
	// 카메라의 값 반환. (씬 파일의 칸 이름 그대로, 사본)
	//==============================================================================
	/**
	 * @param { string } name - 카메라의 이름.
	 * @returns { object | null } 적은 칸. (없는 이름이면 null)
	 */
	getCameraSettings(name) {
		const camera = this.#readList("cameras").find((entry) => entry.name === name);
		return camera !== undefined ? cloneSceneValue(camera) : null;
	}

	//==============================================================================
	// 카메라의 값 고치기. (준 칸만, null 인 칸은 지워 처음 값으로, 없는 이름이면 새로 짓는다)
	// - 값은 월드의 자리다. parent 에 물체의 이름을 적으면 그 물체의 좌표로 읽고 물체를 따라간다. fit 을 적은 카메라는 보는 쪽(eyePosition 에서 targetPosition)만 쓰고 거리와 보는 곳은 물체에 맞춘다.
	//==============================================================================
	/**
	 * @param { string } name - 카메라의 이름.
	 * @param { object } values - 고칠 칸. (isOrthographic, fieldOfView 세로 시야각 라디안, orthographicHeight, nearDistance, farDistance, eyePosition, targetPosition, upDirection, parent, fit)
	 * @example <caption>직교 카메라를 더해 고르기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setCameraSettings("top", { isOrthographic: true, orthographicHeight: 6, eyePosition: [0, 10, 0], targetPosition: [0, 0, 0], upDirection: [0, 0, -1] });
	 * scene.setActiveCamera("top");
	 * scene.draw();
	 * if (!scene.getCamera().isOrthographic()) {
	 * 	throw new Error("the camera should be orthographic");
	 * }
	 * scene.destroy();
	 * @example <caption>자동차 뒤를 따라가는 카메라</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * const car = await scene.addObject({ name: "car", mesh: { type: "box" } });
	 * scene.setCameraSettings("chase", { parent: "car", eyePosition: [0, 2, 5], targetPosition: [0, 0.5, 0] });
	 * car.setSettings({ position: [10, 0, 0] });
	 * scene.draw();
	 * if (scene.getCamera().getEyePosition().x !== 10) {
	 * 	throw new Error("the camera should follow the car");
	 * }
	 * scene.destroy();
	 */
	setCameraSettings(name, values) {
		const cameras = this.#readList("cameras");
		const index = cameras.findIndex((camera) => camera.name === name);
		const nextCamera = mergeSceneRecord(index >= 0 ? cameras[index] : { name: name }, { ...values, name: name });
		checkSceneCamera(nextCamera, `cameras "${name}"`);
		checkSceneAttachments([nextCamera], "cameras", (objectName) => this.#isParentName(objectName));
		if (index >= 0) {
			cameras[index] = nextCamera;
			return;
		}
		this.#data.cameras = [...cameras, nextCamera];
	}

	//==============================================================================
	// 카메라 빼기. (지금 카메라면 첫 카메라가 지금 카메라가 된다)
	//==============================================================================
	/**
	 * @param { string } name - 카메라의 이름. (없으면 아무것도 하지 않는다)
	 */
	removeCamera(name) {
		this.#data.cameras = this.#readList("cameras").filter((camera) => camera.name !== name);
		if (this.#data.activeCamera === name) {
			delete this.#data.activeCamera;
		}
	}

	//==============================================================================
	// 마지막 그리기의 카메라 반환. (3D 점 위에 2D 를 얹을 때, fit 까지 셈한 것)
	//==============================================================================
	/**
	 * @returns { Camera3D } 카메라. (그릴 때마다 문서의 값으로 다시 맞춘다, 고치려면 setCameraSettings)
	 */
	getCamera() {
		return this.#camera;
	}

	//==============================================================================
	// 지금 카메라를 물체에 한 번 맞추기. (보는 쪽은 그대로, 셈한 자리를 문서에 적는다)
	//==============================================================================
	/**
	 * @param { string | null } [objectName] - 물체의 이름. (기본 null 이면 보이는 물체 모두)
	 * @param { number } [margin] - 둘레에 둘 여유의 배. (기본 1.1)
	 */
	fitCamera(objectName = null, margin = DEFAULT_FIT_MARGIN) {
		const settings = this.#readActiveCamera();
		const name = settings !== null ? settings.name : "main";
		this.#applyCamera({ ...(settings !== null ? settings : EMPTY_RECORD), nearDistance: null, farDistance: null, fit: { object: objectName, margin: margin } }, this.#camera.getAspectRatio());
		const camera = this.#camera;
		const values = { ...this.#readCameraPlace(settings, camera), nearDistance: camera.getNearDistance(), farDistance: camera.getFarDistance(), fit: null };
		if (camera.isOrthographic()) {
			values.orthographicHeight = camera.getOrthographicHeight();
		}
		this.setCameraSettings(name, values);
	}

	//==============================================================================
	// 재질 이름 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<string> } 이름. (문서의 차례)
	 */
	getMaterialNameList() {
		return this.#readList("materials").map((material) => material.name);
	}

	//==============================================================================
	// 재질의 값 반환. (씬 파일의 칸 이름 그대로, 사본)
	//==============================================================================
	/**
	 * @param { string } name - 재질의 이름.
	 * @returns { object | null } 적은 칸. (없는 이름이면 null, 프리팹 안의 물체가 쓰는 "파일#이름" 도 읽는다)
	 */
	getMaterialSettings(name) {
		const material = this.#findMaterial(name);
		return material !== null ? cloneSceneValue(material) : null;
	}

	//==============================================================================
	// 재질의 값 고치기. (준 칸만, null 인 칸은 지워 처음 값으로, 없는 이름이면 새로 짓는다, 그 재질을 쓰는 물체가 모두 바뀐다)
	//==============================================================================
	/**
	 * @param { string } name - 재질의 이름.
	 * @param { object } values - 고칠 칸. (type 은 "lit", "toon", "unlit", "skin", 나머지는 그 재질의 세터와 그리기 꼴의 이름, 텍스처는 경로나 { file, isRepeated, isMipmapped, isFiltered, anisotropy })
	 * @returns { Promise<void> } 다 걸리면 풀린다. (꼴이 틀리면 바로 던지고, 텍스처를 읽지 못하면 앞의 값으로 돌리고 거절된다)
	 */
	setMaterialSettings(name, values) {
		if (this.#prefabMaterialTable.has(name)) {
			throw new SceneError3D("prefabReadOnly", `Scene3D: 프리팹 안의 재질은 고치지 못한다. ("${name}", 원본 파일을 고친다)`, { nameList: [name] });
		}
		const materials = this.#readList("materials");
		const index = materials.findIndex((material) => material.name === name);
		const previousMaterial = index >= 0 ? materials[index] : undefined;
		const nextMaterial = mergeSceneRecord(previousMaterial !== undefined ? previousMaterial : { name: name }, { ...values, name: name });
		checkSceneMaterial(nextMaterial, `materials "${name}"`);
		this.#replaceMaterialData(name, nextMaterial);
		const heldList = previousMaterial !== undefined ? [previousMaterial, nextMaterial] : [nextMaterial];
		heldList.forEach((material) => this.#heldMaterialSet.add(material));
		return this.#enqueue(async (serial) => {
			try {
				await this.#syncMaterial(nextMaterial.name, serial);
			}
			catch (error) {
				if (error !== STALE_TASK && this.#readList("materials").includes(nextMaterial)) {
					this.#data.materials = previousMaterial !== undefined ? this.#readList("materials").map((material) => material === nextMaterial ? previousMaterial : material) : this.#readList("materials").filter((material) => material !== nextMaterial);
					await this.#syncMaterial(nextMaterial.name, serial); // 먼저 읽힌 물체가 새 값의 재질을 쥐고 있을 수 있다.
				}
				throw error;
			}
			finally {
				heldList.forEach((material) => this.#heldMaterialSet.delete(material));
			}
		});
	}

	//==============================================================================
	// 재질의 이름 바꾸기. (그 재질을 쓰는 물체의 material 과 drawableMaterials 가 따라 바뀐다, 화면은 그대로)
	//==============================================================================
	/**
	 * @param { string } name - 지금 이름. (없으면 던진다)
	 * @param { string } newName - 새 이름. (비었거나 다른 재질의 이름이면 던진다)
	 */
	renameMaterial(name, newName) {
		const material = this.#readList("materials").find((entry) => entry.name === name);
		if (material === undefined) {
			throw new SceneError3D("materialMissing", `Scene3D: 재질 "${name}" 이(가) 없다.`, { nameList: [name] });
		}
		if (typeof newName !== "string" || newName === "") {
			throw new SceneError3D("nameMissing", "Scene3D: 재질의 name 이(가) 없다.");
		}
		if (newName === name) {
			return;
		}
		if (this.getMaterialNameList().includes(newName) || this.#prefabMaterialTable.has(newName)) {
			throw new SceneError3D("nameRepeated", `Scene3D: 재질의 이름 "${newName}" 이(가) 겹친다.`, { nameList: [newName] });
		}
		for (const entry of new System.Set([material, ...this.#heldMaterialSet])) {
			if (entry.name === name) {
				entry.name = newName;
			}
		}
		for (const data of [...this.#recordList.map((record) => record.data), ...this.#heldObjectSet]) {
			if (data.material === name) {
				data.material = newName;
			}
			const foliageLevelList = isGiven(data.foliage) ? readFoliageTypes(data.foliage).flatMap(readFoliageLevels) : [];
			for (const entry of [...(isGiven(data.drawableMaterials) ? data.drawableMaterials : []), ...foliageLevelList]) {
				if (entry.material === name) {
					entry.material = newName;
				}
			}
		}
		const materialEntry = this.#materialTable.get(name);
		if (materialEntry !== undefined) {
			this.#materialTable.delete(name);
			this.#materialTable.set(newName, materialEntry);
		}
		this.#isObjectListDirty = true;
	}

	//==============================================================================
	// 재질 빼기. (쓰는 물체가 있으면 던진다)
	//==============================================================================
	/**
	 * @param { string } name - 재질의 이름. (없으면 아무것도 하지 않는다)
	 */
	removeMaterial(name) {
		const user = this.#recordList.find((record) => readObjectMaterialNames(record.data).includes(name));
		if (user !== undefined) {
			throw new SceneError3D("materialInUse", `Scene3D: 물체 "${user.data.name}" 이(가) 재질 "${name}" 을(를) 쓴다.`, { nameList: [user.data.name, name] });
		}
		this.#data.materials = this.#readList("materials").filter((material) => material.name !== name);
		this.#deleteMaterialEntry(name);
	}

	//==============================================================================
	// 물체 이름 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<string> } 이름. (그리는 차례, 씬 문서에 적힌 물체만, 프리팹 안의 물체는 SceneObject3D.getPrefabObjectList)
	 */
	getObjectNameList() {
		return this.#recordList.filter((record) => record.root === null).map((record) => record.data.name);
	}

	//==============================================================================
	// 이름으로 물체 찾기.
	//==============================================================================
	/**
	 * @param { string } name - 물체의 이름. (프리팹 안의 물체는 "놓은 물체/안의 물체")
	 * @returns { SceneObject3D | null } 물체. (없으면 null, 같은 물체는 늘 같은 객체)
	 */
	findObject(name) {
		const record = this.#findRecord(name);
		return record !== null ? record.object : null;
	}

	//==============================================================================
	// 태그로 물체 찾기.
	//==============================================================================
	/**
	 * @param { string } tag - 태그. (씬 파일의 tag, 글자까지 같은 것)
	 * @returns { Array<SceneObject3D> } 그 태그를 단 물체. (그리는 차례, 없으면 빈 배열)
	 * @example <caption>맵에 놓인 동전을 모두 찾기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * await scene.addObjectList([1, 5, 10].map((value, index) => ({ name: "coin " + index, tag: "coin", userData: { value: value }, mesh: { type: "cylinder", height: 0.1 }, position: [index, 0.5, 0] })));
	 * const total = scene.findObjectsByTag("coin").reduce((sum, coin) => sum + coin.getUserData().value, 0);
	 * if (total !== 16) {
	 * 	throw new Error("three coins should be worth 16");
	 * }
	 * scene.destroy();
	 */
	findObjectsByTag(tag) {
		return this.#recordList.filter((record) => record.data.tag === tag).map((record) => record.object);
	}

	//==============================================================================
	// 사용자 데이터로 물체 찾기.
	//==============================================================================
	/**
	 * @param { string } name - userData 안의 이름. (맨 위 칸)
	 * @param { any } [value] - 바라는 값. (객체와 배열은 안까지 같은지 본다, 주지 않으면 그 이름을 적은 물체 모두)
	 * @returns { Array<SceneObject3D> } 물체. (그리는 차례, 없으면 빈 배열)
	 */
	findObjectsByUserData(name, value = undefined) {
		return this.#recordList.filter((record) => {
			const userData = record.data.userData;
			return isGiven(userData) && System.Object.prototype.hasOwnProperty.call(userData, name) && (value === undefined || isSameSceneValue(userData[name], value));
		}).map((record) => record.object);
	}

	//==============================================================================
	// 모형을 끼우는 첫 빈 자리 반환.
	//==============================================================================
	/**
	 * @returns { SceneObject3D | null } isSlot 을 켠 첫 물체. (없으면 null)
	 */
	findSlot() {
		const record = this.#recordList.find((entry) => entry.data.isSlot === true);
		return record !== undefined ? record.object : null;
	}

	//==============================================================================
	// 물체 더하기.
	//==============================================================================
	/**
	 * @param { object } settings - 물체의 값. (씬 파일의 칸 이름, name 은 꼭 준다)
	 * @returns { Promise<SceneObject3D> } 모형과 재질까지 걸린 물체. (이름이 겹치거나 꼴이 틀리면 바로 던지고, 파일을 읽지 못하면 빼고 거절된다)
	 */
	addObject(settings) {
		return this.addObjectList([settings]).then((objectList) => objectList[0]);
	}

	//==============================================================================
	// 물체 여럿 더하기. (한 번에 살피고 한 번에 건다, 맵처럼 물체가 많을 때)
	// - 부모는 이미 있는 물체이거나 같은 목록의 물체다. (목록 안의 차례는 상관없다)
	// - 하나라도 틀리면 아무것도 더하지 않는다. 파일을 하나라도 읽지 못하면 모두 빼고 거절된다.
	//==============================================================================
	/**
	 * @param { Array<object> } settingsList - 물체마다의 값. (씬 파일의 칸 이름, name 은 꼭 준다)
	 * @returns { Promise<Array<SceneObject3D>> } 모형과 재질까지 걸린 물체. (준 차례, 이름이 겹치거나 꼴이 틀리면 바로 던진다)
	 * @example <caption>울타리 말뚝을 한 줄로 놓기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * const settingsList = [{ name: "fence" }];
	 * for (let index = 0; index < 20; ++index) {
	 * 	settingsList.push({ name: "post " + index, parent: "fence", mesh: { type: "box", width: 0.1, height: 1, depth: 0.1 }, position: [index, 0.5, 0] });
	 * }
	 * const objectList = await scene.addObjectList(settingsList);
	 * objectList[0].setSettings({ position: [0, 0, 3] });
	 * if (scene.getObjectNameList().length !== 21 || objectList[20].getWorldMatrix().getElements()[14] !== 3) {
	 * 	throw new Error("the posts should follow the fence");
	 * }
	 * scene.destroy();
	 */
	addObjectList(settingsList) {
		const dataTable = new System.Map();
		for (const settings of settingsList) {
			const data = mergeSceneRecord(null, settings);
			if (typeof data.name !== "string" || data.name === "") {
				throw new SceneError3D("nameMissing", "Scene3D: 물체의 name 이(가) 없다.");
			}
			if (this.#recordTable.has(data.name) || dataTable.has(data.name)) {
				throw new SceneError3D("nameRepeated", `Scene3D: 물체의 이름 "${data.name}" 이(가) 겹친다.`, { nameList: [data.name] });
			}
			dataTable.set(data.name, data);
		}
		this.#checkObjects(System.Array.from(dataTable.values(), (data) => ({ data: data, previousData: null })), dataTable);
		const recordList = System.Array.from(dataTable.values(), (data) => this.#createRecord(data));
		for (const record of recordList) {
			this.#recordList.push(record);
			this.#recordTable.set(record.data.name, record);
		}
		this.#isLayoutDirty = true;
		this.#isObjectListDirty = true;
		return this.#enqueue(async (serial) => {
			try {
				await this.#syncObjects(recordList, serial);
			}
			catch (error) {
				if (error !== STALE_TASK) {
					this.removeObjectList(recordList.filter((record) => !record.isRemoved).map((record) => record.data.name));
				}
				throw error;
			}
		}).then(() => recordList.map((record) => record.object));
	}

	//==============================================================================
	// 물체 여럿의 값 고치기. (한 번에 살피고 한 번에 건다, 여럿을 함께 끌거나 게임이 많은 물체를 옮길 때)
	// - 물체마다 준 칸만 고친다. (SceneObject3D.setSettings 와 같다) 부모를 서로 바꾸는 고침도 끝난 모습만 살피므로 한 번에 된다.
	// - 하나라도 틀리면 아무것도 바뀌지 않는다. 파일을 하나라도 읽지 못하면 모두 앞의 값으로 돌아가고 거절된다.
	//==============================================================================
	/**
	 * @param { Array<object> } settingsList - 물체마다 이름(name)과 고칠 칸. (씬 파일의 칸 이름, null 은 그 칸을 지운다)
	 * @returns { Promise<void> } 다 걸리면 풀린다. (없는 물체이거나 꼴이 틀리면 바로 던진다)
	 * @example <caption>물체 셋을 한 번에 들어 올리기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * await scene.addObjectList(["a", "b", "c"].map((name, index) => ({ name: name, mesh: { type: "box" }, position: [index * 2, 0, 0] })));
	 * await scene.setObjectSettingsList(["a", "b", "c"].map((name, index) => ({ name: name, position: [index * 2, 1, 0] })));
	 * if (scene.findObject("c").getWorldMatrix().getElements()[13] !== 1) {
	 * 	throw new Error("the boxes should be lifted");
	 * }
	 * scene.destroy();
	 */
	setObjectSettingsList(settingsList) {
		return this.#changeObjects(settingsList.map((settings) => {
			const record = this.#findRecord(settings.name);
			if (record === null) {
				throw new SceneError3D("objectMissing", `Scene3D: 물체 "${settings.name}" 이(가) 없다.`, { nameList: [settings.name] });
			}
			return { record: record, values: settings };
		}), false);
	}

	//==============================================================================
	// 물체의 이름 바꾸기. (딸린 물체와 카메라와 반사 프로브의 parent, 카메라의 fit.object 가 따라 바뀐다, 화면은 그대로)
	// - "house/door" 처럼 놓은 프리팹 안의 물체를 가리키던 칸도 앞의 이름이 따라 바뀐다.
	// - 구운 라이트맵은 구울 때의 이름으로 찾으므로, 라이트맵이 걸린 씬이면 앞의 이름을 lightmapName 에 적어 둔다.
	//==============================================================================
	/**
	 * @param { string } name - 지금 이름. (없으면 던진다)
	 * @param { string } newName - 새 이름. (비었거나 다른 물체의 이름이면 던진다)
	 * @example <caption>딸린 물체가 있는 물체의 이름 바꾸기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * await scene.addObjectList([{ name: "table" }, { name: "cup", parent: "table", mesh: { type: "cylinder" } }]);
	 * scene.renameObject("table", "desk");
	 * if (scene.findObject("cup").getSettings().parent !== "desk" || scene.findObject("table") !== null) {
	 * 	throw new Error("the cup should follow the desk");
	 * }
	 * scene.destroy();
	 */
	renameObject(name, newName) {
		const record = this.#findRecord(name);
		if (record === null) {
			throw new SceneError3D("objectMissing", `Scene3D: 물체 "${name}" 이(가) 없다.`, { nameList: [name] });
		}
		if (typeof newName !== "string" || newName === "") {
			throw new SceneError3D("nameMissing", "Scene3D: 물체의 name 이(가) 없다.");
		}
		this.#checkDocumentRecord(record);
		if (newName === name) {
			return;
		}
		for (const nextName of [newName, ...record.partList.map((part) => `${newName}/${part.partName}`)]) {
			if (this.#recordTable.has(nextName)) {
				throw new SceneError3D("nameRepeated", `Scene3D: 물체의 이름 "${nextName}" 이(가) 겹친다.`, { nameList: [nextName] });
			}
		}
		const documentNameSet = new System.Set(this.#recordList.filter((entry) => entry.root === null).map((entry) => entry.data.name));
		const innerPrefix = isGiven(record.data.prefab) ? `${name}/` : null;
		const convertReference = (reference) => {
			if (reference === name) {
				return newName;
			}
			return innerPrefix !== null && typeof reference === "string" && reference.startsWith(innerPrefix) && !documentNameSet.has(reference) ? newName + reference.slice(name.length) : reference;
		};
		for (const data of [...this.#recordList.map((entry) => entry.data), ...this.#heldObjectSet]) {
			if (data.name === name) {
				data.name = newName;
				if (isGiven(this.#data.lightmap) && !isGiven(data.lightmapName) && (isGiven(data.mesh) || isGiven(data.model) || isGiven(data.prefab))) {
					data.lightmapName = name;
				}
			}
			if (isGiven(data.parent)) {
				data.parent = convertReference(data.parent);
			}
			if (isGiven(data.foliage) && isGiven(data.foliage.surface)) {
				data.foliage.surface = convertReference(data.foliage.surface);
			}
		}
		for (const camera of this.#readList("cameras")) {
			if (isGiven(camera.fit) && isGiven(camera.fit.object)) {
				camera.fit.object = convertReference(camera.fit.object);
			}
		}
		for (const attached of [...this.#readList("cameras"), ...this.#readList("reflectionProbes")]) {
			if (isGiven(attached.parent)) {
				attached.parent = convertReference(attached.parent);
			}
		}
		this.#recordTable.delete(name);
		this.#recordTable.set(newName, record);
		for (const part of record.partList) {
			this.#recordTable.delete(part.data.name);
			this.#namePart(record, part);
			this.#recordTable.set(part.data.name, part);
		}
		this.#isObjectListDirty = true;
	}

	//==============================================================================
	// 물체의 차례 바꾸기. (문서의 차례가 곧 그리는 차례다, 딸린 물체는 따라 옮기지 않는다)
	//==============================================================================
	/**
	 * @param { Array<string> } nameList - 옮길 물체의 이름. (준 차례로 놓인다, 모든 이름을 주면 그 차례가 된다)
	 * @param { string | null } [nextName] - 이 물체 바로 앞에 놓는다. (기본 null 이면 맨 뒤, 옮기는 물체면 던진다)
	 * @example <caption>바닥을 맨 앞으로 옮기기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * await scene.addObjectList([{ name: "box" }, { name: "ball" }, { name: "ground" }]);
	 * scene.reorderObjectList(["ground"], "box");
	 * if (scene.getObjectNameList().join() !== "ground,box,ball") {
	 * 	throw new Error("the ground should come first");
	 * }
	 * scene.destroy();
	 */
	reorderObjectList(nameList, nextName = null) {
		const movedSet = new System.Set();
		for (const name of nameList) {
			const record = this.#findRecord(name);
			if (record === null) {
				throw new SceneError3D("objectMissing", `Scene3D: 물체 "${name}" 이(가) 없다.`, { nameList: [name] });
			}
			this.#checkDocumentRecord(record);
			movedSet.add(record);
		}
		const nextRecord = nextName !== null ? this.#findRecord(nextName) : null;
		if (nextName !== null && (nextRecord === null || movedSet.has(nextRecord))) {
			throw new System.Error(`Scene3D: 물체 "${nextName}" 앞에 놓지 못한다. (없거나 옮기는 물체다)`);
		}
		if (nextRecord !== null) {
			this.#checkDocumentRecord(nextRecord);
		}
		const recordList = this.#recordList.filter((record) => record.root === null && !movedSet.has(record));
		recordList.splice(nextRecord !== null ? recordList.indexOf(nextRecord) : recordList.length, 0, ...movedSet);
		this.#recordList = recordList;
		this.#placeParts();
		this.#isObjectListDirty = true;
		this.#isProbeDirty = true;
	}

	//==============================================================================
	// 물체 빼기. (딸린 물체와 카메라와 반사 프로브도 같이 뺀다)
	//==============================================================================
	/**
	 * @param { string } name - 물체의 이름. (없거나 프리팹 안의 물체면 아무것도 하지 않는다)
	 */
	removeObject(name) {
		this.removeObjectList([name]);
	}

	//==============================================================================
	// 물체 여럿 빼기. (딸린 물체와 카메라와 반사 프로브도 같이 뺀다)
	//==============================================================================
	/**
	 * @param { Array<string> } nameList - 물체의 이름. (없는 이름과 프리팹 안의 물체는 건너뛴다)
	 */
	removeObjectList(nameList) {
		const removedList = nameList.map((name) => this.#findRecord(name)).filter((record) => record !== null && record.root === null);
		if (removedList.length === 0) {
			return;
		}
		const childTable = new System.Map();
		for (const record of this.#recordList) {
			const parentName = record.data.parent;
			if (isGiven(parentName)) {
				const childList = childTable.get(parentName);
				if (childList === undefined) {
					childTable.set(parentName, [record]);
				}
				else {
					childList.push(record);
				}
			}
		}
		const removedNameSet = new System.Set();
		while (removedList.length > 0) {
			const record = removedList.pop();
			if (record.isRemoved) {
				continue;
			}
			record.isRemoved = true;
			removedNameSet.add(record.data.name);
			this.#recordTable.delete(record.data.name);
			this.#releaseRecordSource(record);
			const childList = childTable.get(record.data.name);
			if (childList !== undefined) {
				removedList.push(...childList);
			}
		}
		this.#recordList = this.#recordList.filter((record) => !record.isRemoved);
		this.#isObjectListDirty = true;
		this.#isLayoutDirty = true;
		this.#isProbeDirty = true;
		this.#readList("cameras").filter((camera) => removedNameSet.has(camera.parent)).forEach((camera) => this.removeCamera(camera.name));
		const probes = this.#readList("reflectionProbes");
		const keptProbes = probes.filter((probe) => !removedNameSet.has(probe.parent));
		if (keptProbes.length < probes.length) {
			this.setSettings(SceneSection3D.reflectionProbes, keptProbes.length > 0 ? keptProbes : null).catch((error) => {
				System.console.error("Scene3D: 물체를 뺀 뒤 반사 프로브를 다시 짓지 못했습니다.", error);
			});
		}
	}

	//==============================================================================
	// 프리팹 파일을 다시 읽어 놓은 자리마다 갈아 끼우기. (편집기가 원본을 고쳐 저장했을 때, 놓은 물체의 값은 그대로)
	// - 안의 물체는 새로 짓는다. 앞서 받은 안쪽 물체의 객체는 뺀 물체가 되니 다시 찾는다.
	//==============================================================================
	/**
	 * @param { string } file - 프리팹 파일의 경로. (씬 파일의 폴더에서 본 자리, 다른 프리팹이 품은 것이어도 된다)
	 * @param { Uint8Array | ArrayBuffer | null } [bytes] - 새 파일. (기본 null 이면 앞에 받은 것이나 읽는 함수로 읽는다)
	 * @returns { Promise<void> } 다 걸리면 풀린다. (읽지 못하면 모두 앞의 모습 그대로 두고 거절된다)
	 * @example <caption>놓인 나무를 모두 키 큰 나무로 바꾸기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const writeTree = (height) => new TextEncoder().encode(JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "trunk", mesh: { type: "box", height: height } }] }));
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setFileBytes("tree.scene3d.json", writeTree(1));
	 * const tree = await scene.addObject({ name: "tree", prefab: "tree.scene3d.json" });
	 * await scene.reloadPrefab("tree.scene3d.json", writeTree(4));
	 * if (tree.getBounds().maximum[1] !== 2) {
	 * 	throw new Error("the tree should be taller");
	 * }
	 * scene.destroy();
	 */
	reloadPrefab(file, bytes = null) {
		const key = joinScenePath("", file);
		const previousBytes = this.#givenFileTable.get(key);
		if (bytes !== null) {
			this.setFileBytes(key, bytes);
		}
		const givenBytes = this.#givenFileTable.get(key);
		this.#stalePrefabFileSet.add(key);
		this.#recordList.filter((record) => isGiven(record.data.streaming)).forEach((record) => {
			record.isStreamingFailed = false;
		});
		return this.#enqueue(async (serial) => {
			const prefab = this.#prefabTable.get(key);
			const userList = this.#recordList.filter((record) => record.prefabFileList.includes(key));
			const prefabKeyList = userList.map((record) => record.prefabKey);
			this.#forgetPrefab(key);
			try {
				await this.#syncObjects(userList, serial);
			}
			catch (error) {
				if (error !== STALE_TASK) {
					this.#stalePrefabFileSet.delete(key);
					this.#forgetPrefab(key);
					if (prefab !== undefined) {
						this.#addPrefab(prefab);
					}
					userList.forEach((record, index) => {
						record.prefabKey = prefabKeyList[index];
					});
					if (bytes !== null && this.#givenFileTable.get(key) === givenBytes) {
						this.setFileBytes(key, previousBytes !== undefined ? previousBytes : null);
					}
					await this.#syncObjects(userList.flatMap((record) => record.partList), serial); // 새로 지은 재질을 앞의 것으로 되돌린다.
				}
				throw error;
			}
			this.#stalePrefabFileSet.delete(key);
			if (prefab !== undefined) {
				prefab.materials.filter((material) => !this.#prefabMaterialTable.has(material.name)).forEach((material) => this.#deleteMaterialEntry(material.name));
			}
		});
	}

	//==============================================================================
	// 장면의 경계 상자 반환. (보이는 물체 모두, 기본 자세와 건 클립이 도는 동안 뻗는 자리까지)
	//==============================================================================
	/**
	 * @returns { { minimum: Array<number>, maximum: Array<number> } | null } 월드의 상자. (보이는 것이 없으면 null)
	 */
	getBounds() {
		this.refreshLayout();
		return cloneSceneValue(this.#sceneBounds);
	}

	//==============================================================================
	// 광선에 맞는 가장 가까운 물체. (클릭과 터치로 고르기, 시야가 가렸는지 보기, 유니티의 Physics.Raycast, 언리얼의 LineTrace 자리)
	// - 충돌체가 아니라 그려지는 세모를 맞힌다. 도형, 모형(건 클립이나 게임이 잡은 지금 자세, 모프는 보지 않는다), 지형, 뿌리기(심은 것 하나까지, 가장 가까운 단계의 모양)다.
	// - 세모는 앞뒤를 가리지 않고, 재질의 투명한 자리도 맞는다. 숨긴 드로어블은 맞지 않는다.
	// - 경계 상자로 먼저 거르고 가까운 것부터 세모를 본다. 아직 읽는 중인 물체는 맞지 않는다.
	//==============================================================================
	/**
	 * @param { Vector3 } origin - 월드의 시작 자리.
	 * @param { Vector3 } direction - 방향. (길이는 상관없다, 0 이면 null 을 돌려준다)
	 * @param { number } [maximumDistance] - 볼 거리. (미터, 기본은 끝없이)
	 * @param { object } [options] - 맞힐 물체를 고르는 꼴.
	 * @param { boolean } [options.includesHidden] - 숨긴 물체도 맞힐지. (기본 false)
	 * @param { (object: SceneObject3D, prefabObject: SceneObject3D | null) => boolean } [options.filter] - 맞힐 물체면 true. (제 몸을 빼거나 태그로 고르기, 돌려주는 것과 같은 두 물체를 받는다)
	 * @returns { { object: SceneObject3D, prefabObject: SceneObject3D | null, distance: number, position: Vector3, normal: Vector3, foliageInstanceId: number | null } | null }
	 *   object 는 씬 문서의 물체다. 프리팹을 놓은 물체면 prefabObject 가 맞은 안의 물체다. normal 은 광선이 온 쪽을 보는 면의 노멀(길이 1)이고, foliageInstanceId 는 맞은 심은 것의 번호(FoliageData.getInstance)다. 맞은 것이 없으면 null.
	 * @example <caption>화면에서 누른 자리의 물체 고르기</caption>
	 * import { Rect, Scene3D, Vector2 } from "./build/vanilla.js";
	 *
	 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
	 * scene.setCameraSettings("main", { eyePosition: [0, 2, 6], targetPosition: [0, 0.5, 0] });
	 * scene.addObject({ name: "ground", mesh: { type: "plane", width: 20, depth: 20 } });
	 * scene.addObject({ name: "crate", tag: "item", mesh: { type: "box", width: 1, height: 1, depth: 1 }, position: [0, 0.5, 0] });
	 * await scene.waitUntilReady();
	 * scene.draw(null, [0, 0, 640, 360]);
	 * const ray = scene.getCamera().unprojectToRay(Vector2.create(320, 180), Rect.create(0, 0, 640, 360));
	 * const hit = scene.raycast(ray.origin, ray.direction, 100, { filter: (object) => object.getTag() === "item" });
	 * if (hit === null || hit.object.getName() !== "crate") {
	 * 	throw new Error("the crate was not hit");
	 * }
	 * console.log(hit.distance, hit.position.y, hit.normal.z);
	 */
	raycast(origin, direction, maximumDistance = System.Infinity, options = {}) {
		const length = System.Math.hypot(direction.x, direction.y, direction.z);
		if (!(length > 0 && length < System.Infinity)) {
			return null;
		}
		this.refreshLayout();
		const ray = { origin: [origin.x, origin.y, origin.z], direction: [direction.x / length, direction.y / length, direction.z / length] };
		const candidateList = [];
		for (const record of this.#recordList) {
			if (!record.isShown && options.includesHidden !== true) {
				continue;
			}
			const distance = this.#readRayBoundsDistance(record, ray);
			if (distance !== null && distance <= maximumDistance) {
				candidateList.push({ record: record, distance: distance });
			}
		}
		candidateList.sort((first, second) => first.distance - second.distance);
		let nearest = null;
		for (const { record, distance } of candidateList) {
			if (nearest !== null && distance > nearest.distance) {
				break;
			}
			const object = record.root !== null ? record.root.object : record.object;
			const prefabObject = record.root !== null ? record.object : null;
			if (options.filter !== undefined && options.filter(object, prefabObject) !== true) {
				continue;
			}
			const hit = this.#raycastRecord(record, ray, nearest !== null ? nearest.distance : maximumDistance);
			if (hit !== null && (nearest === null || hit.distance < nearest.distance)) {
				nearest = { object: object, prefabObject: prefabObject, ...hit };
			}
		}
		if (nearest === null) {
			return null;
		}
		const { object, prefabObject, distance, normal, foliageInstanceId } = nearest;
		const position = Vector3.from(ray.origin.map((value, axis) => value + ray.direction[axis] * distance));
		return { object: object, prefabObject: prefabObject, distance: distance, position: position, normal: Vector3.from(normal), foliageInstanceId: foliageInstanceId };
	}

	//==============================================================================
	// 광선이 물체를 두르는 것에 닿는 거리. (빗나가거나 그리는 것이 없으면 null, 자세가 바뀌는 모형은 지금 자세의 경계 구로 본다)
	//==============================================================================
	#readRayBoundsDistance(record, ray) {
		if (record.worldBounds === null || record.partList.length > 0) {
			return null;
		}
		if (record.model === null || !this.#isPosed(record)) {
			return intersectRayBounds(ray, record.worldBounds);
		}
		this.#refreshPose(record);
		const { center, radius } = record.model.getBoundingSphere();
		const elements = record.modelMatrix.getElements();
		const scale = System.Math.max(...[0, 4, 8].map((column) => System.Math.hypot(elements[column], elements[column + 1], elements[column + 2])));
		return intersectRaySphere(ray, transformPosition(record.modelMatrix, center), radius * scale);
	}

	//==============================================================================
	// 물체 하나의 세모에 광선 쏘기.
	//==============================================================================
	#raycastRecord(record, ray, maximumDistance) {
		if (record.terrain !== null) {
			const hit = record.terrain.getTerrain().raycast(record.terrain.getDataEntry().data, Vector3.from(ray.origin), Vector3.from(ray.direction), maximumDistance);
			return hit !== null ? { distance: hit.distance, normal: hit.normal.toArray(), foliageInstanceId: null } : null;
		}
		if (record.foliage !== null) {
			return this.#raycastFoliage(record, ray, maximumDistance);
		}
		let partList = [];
		if (record.meshEntry !== null) {
			if (record.meshEntry.rayPartList === undefined) {
				const { positions, indices } = createSceneGeometry(record.data.mesh);
				record.meshEntry.rayPartList = [{ positions: positions, indices: indices !== undefined ? indices : null }];
			}
			partList = record.meshEntry.rayPartList;
		}
		else if (record.model !== null) {
			partList = readModelParts(this.#readDrawnModel(record));
			partList = record.hiddenDrawableSet !== null ? partList.filter((part, drawableIndex) => !record.hiddenDrawableSet.has(drawableIndex)) : partList;
		}
		const hit = raycastParts(ray, partList, record.modelMatrix.getElements(), maximumDistance);
		return hit !== null ? { ...hit, foliageInstanceId: null } : null;
	}

	//==============================================================================
	// 심은 것에 광선 쏘기. (경계 구에 닿는 것만 가까운 것부터 세모를 본다)
	//==============================================================================
	#raycastFoliage(record, ray, maximumDistance) {
		const instanceList = record.foliage.getFoliage().readRayInstances(record.foliage.getDataEntry().data, Vector3.from(ray.origin), Vector3.from(ray.direction), maximumDistance);
		instanceList.sort((first, second) => first.distance - second.distance || first.id - second.id);
		const offset = record.worldMatrix.getElements();
		let nearest = null;
		for (const { id, typeIndex, distance, elements } of instanceList) {
			if (nearest !== null && distance > nearest.distance) {
				break;
			}
			const worldElements = System.Array.from(elements, (value, index) => index >= 12 && index < 15 ? value + offset[index] : value);
			const hit = raycastParts(ray, record.foliage.readRayParts(typeIndex), worldElements, nearest !== null ? nearest.distance : maximumDistance);
			if (hit !== null && (nearest === null || hit.distance < nearest.distance)) {
				nearest = { ...hit, foliageInstanceId: id };
			}
		}
		return nearest;
	}

	//==============================================================================
	// 렌더러 반환. (컨텍스트를 되살리면 새 렌더러다, 고친 값은 문서에 담기지 않는다)
	//==============================================================================
	/**
	 * @returns { ToonRenderer | null } 렌더러. (지웠거나 컨텍스트를 잃은 동안은 null)
	 */
	getRenderer() {
		if (this.#renderer !== null) {
			this.refreshLayout(); // 물체에 단 빛까지 걸린 렌더러를 준다.
		}
		return this.#renderer;
	}

	//==============================================================================
	// 후처리 반환. (처음 그릴 때 짓는다)
	//==============================================================================
	/**
	 * @returns { PostProcessStack | null } 후처리. (쓰지 않거나 아직 그리지 않았으면 null)
	 */
	getPostProcess() {
		return this.#postProcess;
	}

	//==============================================================================
	// 해 그림자 판 반환. (처음 그릴 때 짓는다)
	//==============================================================================
	/**
	 * @returns { ShadowMap | null } 그림자 판. (쓰지 않거나 아직 그리지 않았으면 null)
	 */
	getShadowMap() {
		return this.#shadowMap;
	}

	//==============================================================================
	// 화면 바깥선 반환. (처음 그릴 때 짓는다)
	//==============================================================================
	/**
	 * @returns { ScreenOutline | null } 바깥선. (쓰지 않거나 아직 그리지 않았으면 null)
	 */
	getScreenOutline() {
		return this.#screenOutline;
	}

	//==============================================================================
	// 시간 보내기. (클립과 셰이더의 시간 애니메이션, 프레임마다 draw 앞에)
	//==============================================================================
	/**
	 * @param { number } deltaTime - 흐른 시간. (초)
	 */
	update(deltaTime) {
		this.#elapsedTime += deltaTime;
		this.#updateStreaming();
		this.#updateMtoonSets(deltaTime);
		for (const record of this.#recordList) {
			const animation = record.data.animation;
			if (!isGiven(animation) || animation.isPlaying === false || record.clipName === null) {
				continue;
			}
			const time = record.time + deltaTime * (isGiven(animation.timeScale) ? animation.timeScale : 1);
			const nextTime = animation.isLoop === false ? System.Math.max(0, System.Math.min(record.clipDuration, time)) : time;
			if (nextTime === record.time && animation.isLoop === false) {
				continue; // 끝에서 멈췄다.
			}
			record.time = nextTime;
			record.isPoseDirty = true;
		}
	}

	//==============================================================================
	// 그리기. (그림자, 반사 프로브, 장면, 후처리까지 한 프레임, 묶여 있던 프레임 버퍼와 뷰포트는 되돌린다)
	//==============================================================================
	/**
	 * @param { WebGLFramebuffer | null } [outputFramebuffer] - 낼 프레임 버퍼. (기본 null 은 캔버스, 후처리를 쓰지 않으면 깊이가 붙어 있어야 한다)
	 * @param { Array<number> | null } [outputViewport] - 낼 자리 [x, y, 너비, 높이]. (픽셀, 왼쪽 아래 원점, 기본 null 은 캔버스 전체)
	 * @example <caption>캔버스를 반으로 나눠 씬 둘 견주기</caption>
	 * import { Scene3D } from "./vanilla.js";
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 240 });
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const studioScene = await Scene3D.loadFromUrl(webGL2RenderingContext, "tools/sceneviewer/scenes/studio.scene3d.json");
	 * const toonScene = await Scene3D.loadFromUrl(webGL2RenderingContext, "tools/sceneviewer/scenes/toon.scene3d.json");
	 * studioScene.draw(null, [0, 0, 320, 240]);
	 * toonScene.draw(null, [320, 0, 320, 240]);
	 * if (webGL2RenderingContext.getError() !== 0) {
	 * 	throw new Error("unexpected WebGL error");
	 * }
	 */
	draw(outputFramebuffer = null, outputViewport = null) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		this.#drawTo(outputFramebuffer, outputViewport !== null ? outputViewport : [0, 0, webGL2RenderingContext.drawingBufferWidth, webGL2RenderingContext.drawingBufferHeight], false);
	}

	//==============================================================================
	// 노드 뷰에 붙이기. (엔진 씬 안, ToonView3D 가 그려질 때마다 노드 사각형에 이 씬을 그린다)
	// - 뷰의 렌더러와 그리기 함수를 이 씬의 것으로 바꾼다. 뷰의 카메라(ToonView3D.getCamera)는 그릴 때마다 씬의 카메라와 같게 맞춰, projectToView 로 3D 점 위에 2D 를 얹을 수 있다.
	// - 시간은 엔진 씬의 tick 에서 update 로 보낸다.
	// - 아래의 2D 가 비치게 하려면 environment.backgroundAlpha 를 0 으로 둔다.
	//==============================================================================
	/**
	 * @param { ToonView3D } view - 노드에 붙인 ToonView3D.
	 * @example <caption>UI 노드 안에 씬 띄우기</caption>
	 * import { Engine, EngineConfiguration, Scene, Scene3D, ToonView3D, Vector2, WorldNode } from "./vanilla.js";
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		this.modelScene = await Scene3D.loadFromUrl(engine.getGraphic().getWebGL2RenderingContext(), "tools/sceneviewer/scenes/toon.scene3d.json");
	 * 		const node = new WorldNode();
	 * 		node.setContentSizeXY(320, 240);
	 * 		node.setLocalPosition(Vector2.create(320, 180));
	 * 		this.getRoot().addChild(node);
	 * 		this.modelScene.attachToView(node.addComponent(ToonView3D));
	 * 	}
	 * 	tick(timeDelta) {
	 * 		super.tick(timeDelta);
	 * 		this.modelScene.update(timeDelta);
	 * 	}
	 * }
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * new Engine(engineConfiguration).run(new MainScene());
	 */
	attachToView(view) {
		this.#viewSet.add(view);
		view.setRenderer(this.#renderer);
		view.setDrawCallback((renderer, camera, screenRect, webGL2RenderingContext, output) => {
			this.#drawTo(output.outputFramebuffer, output.outputViewport, true);
			this.#copyCameraTo(camera);
		});
	}

	//==============================================================================
	// 노드 뷰에서 떼기. (그 뷰는 아무것도 그리지 않는다)
	//==============================================================================
	/**
	 * @param { ToonView3D } view - attachToView 에 준 뷰.
	 */
	detachFromView(view) {
		if (!this.#viewSet.delete(view)) {
			return;
		}
		view.setDrawCallback(null);
		view.setRenderer(null);
	}

	//==============================================================================
	// 물체의 값 읽기. (SceneObject3D 가 부른다)
	//==============================================================================
	/**
	 * @param { object } record - 물체의 상태.
	 * @returns { object } 적은 칸의 사본.
	 * @private
	 */
	readObjectSettings(record) {
		this.#writeAnimationTime(record);
		return cloneSceneValue(record.data);
	}

	//==============================================================================
	// 물체의 값 고치기. (SceneObject3D 가 부른다)
	//==============================================================================
	/**
	 * @param { object } record - 물체의 상태.
	 * @param { object } values - 고칠 칸.
	 * @param { boolean } [isFileChanged] - 경로는 같아도 파일이 바뀌었는지. (기본 false)
	 * @returns { Promise<void> } 다 걸리면 풀린다.
	 * @private
	 */
	changeObject(record, values, isFileChanged = false) {
		return this.#changeObjects([{ record: record, values: values }], isFileChanged);
	}

	//==============================================================================
	// 물체 여럿의 값 고치기. (모두 살핀 뒤에 바꾼다, 파일을 읽지 못하면 모두 앞의 값으로)
	//==============================================================================
	#changeObjects(entryList, isFileChanged) {
		const changeTable = new System.Map(); // 상태 → { data, previousData }. (같은 물체를 거듭 주면 이어 고친다)
		const dataTable = new System.Map();
		for (const { record, values } of entryList) {
			if (record.isRemoved) {
				throw new System.Error(`Scene3D: 뺀 물체는 고치지 못한다. ("${record.data.name}")`);
			}
			this.#checkDocumentRecord(record);
			if (values.name !== undefined && values.name !== record.data.name) {
				throw new System.Error("Scene3D: 물체의 이름은 바꾸지 못한다. (renameObject 로 바꾼다)");
			}
			this.#writeAnimationTime(record);
			const change = changeTable.get(record);
			const data = mergeSceneRecord(change !== undefined ? change.data : record.data, values);
			changeTable.set(record, { data: data, previousData: record.data });
			dataTable.set(data.name, data);
		}
		this.#checkObjects(changeTable.values(), dataTable);
		const sourceRecordList = [];
		for (const [record, { data, previousData }] of changeTable) {
			this.#replaceObjectData(record, data);
			if (isFileChanged || SOURCE_VALUE_NAME_LIST.some((name) => previousData[name] !== data[name] && !isSameSceneValue(previousData[name], data[name]))) {
				sourceRecordList.push(record);
			}
		}
		if (sourceRecordList.length === 0) {
			return System.Promise.resolve();
		}
		changeTable.forEach((change) => this.#heldObjectSet.add(change.previousData));
		return this.#enqueue(async (serial) => {
			try {
				await this.#syncObjects(sourceRecordList, serial);
			}
			catch (error) {
				if (error !== STALE_TASK) {
					for (const [record, { data, previousData }] of changeTable) {
						if (record.data === data) {
							this.#replaceObjectData(record, previousData);
						}
					}
				}
				throw error;
			}
			finally {
				changeTable.forEach((change) => this.#heldObjectSet.delete(change.previousData));
			}
		});
	}

	//==============================================================================
	// 받은 파일로 물체의 값 고치기. (읽지 못하는 파일이면 그 경로의 앞 파일로 되돌린다, SceneObject3D 가 부른다)
	//==============================================================================
	/**
	 * @param { object } record - 물체의 상태.
	 * @param { object } values - 고칠 칸.
	 * @param { string } file - 파일의 경로.
	 * @param { Uint8Array | ArrayBuffer } bytes - 파일의 바이트.
	 * @returns { Promise<void> } 다 걸리면 풀린다.
	 * @private
	 */
	async changeObjectFile(record, values, file, bytes) {
		const previousBytes = this.#givenFileTable.get(joinScenePath("", file));
		this.setFileBytes(file, bytes);
		try {
			await this.changeObject(record, values, true);
		}
		catch (error) {
			this.setFileBytes(file, previousBytes !== undefined ? previousBytes : null);
			throw error;
		}
	}

	//==============================================================================
	// 월드 행렬과 경계 다시 셈하기. (물체의 자리나 모형이 바뀐 때만)
	//==============================================================================
	/**
	 * @private
	 */
	refreshLayout() {
		if (!this.#isLayoutDirty) {
			return;
		}
		this.#isLayoutDirty = false;
		this.#layoutSerial += 1;
		let casterBounds = null;
		let sceneBounds = null;
		for (const record of this.#recordList) {
			this.#refreshRecordLayout(record);
			if (!record.isShown || record.partList.length > 0) {
				continue; // 프리팹을 놓은 물체의 상자는 안의 물체가 이미 든다.
			}
			sceneBounds = uniteBounds(sceneBounds, record.worldMotionBounds);
			if (record.isShadowCaster) {
				casterBounds = uniteBounds(casterBounds, record.worldMotionBounds);
			}
		}
		for (const record of this.#recordList) {
			if (record.partList.length > 0) {
				// 프리팹을 놓은 물체의 상자. (안의 보이는 것 모두, 통째로 숨겼으면 안의 것 모두)
				const boundsPartList = record.isShown ? record.partList.filter((part) => part.isShown) : record.partList;
				record.worldBounds = boundsPartList.reduce((bounds, part) => uniteBounds(bounds, part.sourceKey !== "" ? part.worldBounds : null), null);
				record.worldMotionBounds = boundsPartList.reduce((bounds, part) => uniteBounds(bounds, part.sourceKey !== "" ? part.worldMotionBounds : null), null);
			}
		}
		this.#casterBounds = casterBounds;
		this.#sceneBounds = sceneBounds;
		this.#refreshObjectLights();
		for (const { settings, probe } of this.#attachedProbeList) {
			const options = this.#createProbeOptions(settings);
			if (options.position.some((value, axis) => value !== probe.getOptions().position[axis])) {
				probe.setOptions(options);
			}
		}
	}

	//==============================================================================
	// 물체에 단 빛을 장면 빛에 걸기. (빛이나 물체의 자리가 바뀐 때만)
	//==============================================================================
	#refreshObjectLights() {
		const objectLightList = this.#recordList.filter((record) => record.isShown && isGiven(record.data.light)).map((record) => createObjectLight(record.data.light, record.worldMatrix));
		if (isSameSceneValue(objectLightList, this.#objectLightList)) {
			return;
		}
		this.#objectLightList = objectLightList;
		this.#isProbeDirty = true;
		if (this.#renderer !== null) {
			applyPointLights(this.#renderer.getLightSet().getLightEnvironment(), this.#readSection(SceneSection3D.light), objectLightList);
		}
	}

	//==============================================================================
	// 카메라나 반사 프로브가 달릴 수 있는 물체의 이름인지. (씬 문서에 적힌 물체만)
	//==============================================================================
	#isParentName(name) {
		const record = this.#findRecord(name);
		return record !== null && record.root === null;
	}

	//==============================================================================
	// 카메라나 반사 프로브가 달린 물체의 월드 행렬. (달리지 않았으면 null)
	//==============================================================================
	#readAttachedMatrix(settings) {
		const record = isGiven(settings.parent) ? this.#findRecord(settings.parent) : null;
		if (record === null) {
			return null;
		}
		this.refreshLayout();
		return record.worldMatrix;
	}

	//==============================================================================
	// 카메라의 지금 눈과 보는 곳을 문서의 값으로. (물체에 달렸으면 그 물체의 좌표)
	//==============================================================================
	#readCameraPlace(settings, camera) {
		const matrix = settings !== null ? this.#readAttachedMatrix(settings) : null;
		const inverseMatrix = matrix !== null ? Matrix4.createInverse(matrix) : null;
		const [eyePosition, targetPosition] = [camera.getEyePosition(), camera.getTargetPosition()].map((point) => inverseMatrix !== null ? transformPosition(inverseMatrix, point.toArray()) : point.toArray());
		return { eyePosition: eyePosition, targetPosition: targetPosition };
	}

	//==============================================================================
	// 반사 프로브의 월드 값. (적지 않은 구역은 자리에서 반 변 5 미터, 물체에 달렸으면 자리와 상자를 함께 옮긴다)
	//==============================================================================
	#createProbeOptions(settings) {
		const { name, parent, faceFiles, ...values } = settings;
		const position = isGiven(values.position) ? values.position : [0, 0, 0];
		const options = { position: position, minimum: position.map((value) => value - DEFAULT_PROBE_EXTENT), maximum: position.map((value) => value + DEFAULT_PROBE_EXTENT) };
		for (const valueName of System.Object.keys(values)) {
			if (isGiven(values[valueName])) {
				options[valueName] = values[valueName];
			}
		}
		if (isGiven(faceFiles)) {
			options.refresh = ReflectionProbeRefresh.manual;
		}
		const matrix = this.#readAttachedMatrix(settings);
		if (matrix !== null) {
			const move = transformPosition(matrix, position).map((value, axis) => value - position[axis]);
			for (const valueName of ["position", "minimum", "maximum", "projectionMinimum", "projectionMaximum"]) {
				if (isGiven(options[valueName])) {
					options[valueName] = options[valueName].map((value, axis) => value + move[axis]);
				}
			}
		}
		return options;
	}

	//==============================================================================
	// 물체 하나의 월드 행렬과 경계. (부모부터, 자신도 부모도 바뀌지 않았으면 앞의 값 그대로)
	//==============================================================================
	#refreshRecordLayout(record) {
		if (record.layoutSerial === this.#layoutSerial) {
			return;
		}
		record.layoutSerial = this.#layoutSerial;
		const data = record.data;
		const parentRecord = isGiven(data.parent) ? this.#findRecord(data.parent) : null;
		if (parentRecord !== null) {
			this.#refreshRecordLayout(parentRecord);
		}
		record.isLayoutChanged = record.isLayoutDirty || (parentRecord !== null && parentRecord.isLayoutChanged);
		if (!record.isLayoutChanged) {
			return;
		}
		record.isLayoutDirty = false;
		let worldMatrix = parentRecord !== null ? parentRecord.worldMatrix.clone() : Matrix4.createIdentity();
		const isParentShown = parentRecord === null || parentRecord.isShown;
		if (isGiven(data.position)) {
			worldMatrix.translate(data.position[0], data.position[1], data.position[2]);
		}
		if (isGiven(data.rotation)) {
			const rotation = Quaternion.create(data.rotation[0], data.rotation[1], data.rotation[2], data.rotation[3]).normalize();
			worldMatrix.multiply(Matrix4.createRotationFromQuaternion(rotation));
		}
		if (isGiven(data.scale)) {
			worldMatrix.scale(data.scale[0], data.scale[1], data.scale[2]);
		}
		if (isGiven(data.terrain) || isGiven(data.foliage)) {
			// 지형과 뿌리기는 옮기기만 한다. (부모가 돌거나 커도 그 자리에 곧게 놓인다)
			const elements = worldMatrix.getElements();
			worldMatrix = Matrix4.createTranslation(elements[12], elements[13], elements[14]);
		}
		record.worldMatrix = worldMatrix;
		record.collisionMatrix = composeCollisionMatrix(parentRecord, data, worldMatrix);
		record.isShown = isParentShown && data.isVisible !== false;
		const restBounds = record.restBounds;
		let modelMatrix = worldMatrix;
		if (isGiven(data.fit) && restBounds !== null) {
			const fit = readFitTransform(restBounds, isGiven(data.fit.size) ? data.fit.size : 1, isGiven(data.fit.axis) ? data.fit.axis : "largest");
			modelMatrix = worldMatrix.clone();
			modelMatrix.translate(fit.translation[0], fit.translation[1], fit.translation[2]);
			modelMatrix.scale(fit.scale, fit.scale, fit.scale);
		}
		record.modelMatrix = modelMatrix;
		if (record.terrain !== null) {
			this.#placeTerrain(record.terrain.getTerrain(), worldMatrix);
		}
		if (record.foliage !== null) {
			this.#placeTerrain(record.foliage.getFoliage(), worldMatrix);
		}
		record.worldBounds = transformBounds(restBounds, modelMatrix);
		record.worldMotionBounds = transformBounds(uniteBounds(restBounds, this.#readMotionBounds(record)), modelMatrix);
	}

	//==============================================================================
	// 지형이나 뿌리기의 자리 맞추기. (옮긴 때만, 지형은 자리를 걸면 모든 조각을 다시 담는다)
	//==============================================================================
	#placeTerrain(terrain, worldMatrix) {
		const elements = worldMatrix.getElements();
		const position = terrain.getPosition();
		if (position.x !== elements[12] || position.y !== elements[13] || position.z !== elements[14]) {
			terrain.setPosition(elements[12], elements[13], elements[14]);
		}
	}

	//==============================================================================
	// 고친 지형 자료를 GPU 와 경계에 옮기기. (SceneObject3D 가 부른다)
	//==============================================================================
	/**
	 * @param { object } record - 물체의 상태.
	 * @param { object | null | undefined } region - 바뀐 네모. (null 이면 하지 않는다, undefined 면 전체)
	 * @param { "heights" | "weights" | "holes" } kind - 무엇이 바뀌었는지.
	 * @private
	 */
	updateObjectTerrain(record, region, kind) {
		if (record.terrain === null || region === null) {
			return;
		}
		const dataEntry = record.terrain.getDataEntry();
		dataEntry.isEdited = true;
		dataEntry.heightRevision += kind !== "weights" ? 1 : 0;
		for (const user of this.#recordList) {
			if (user.terrain === null || user.terrain.getDataEntry() !== dataEntry) {
				continue;
			}
			const terrain = user.terrain.getTerrain();
			if (kind === "holes") {
				terrain.updateHoles(dataEntry.data, region);
			}
			else if (kind === "heights") {
				terrain.updateHeights(dataEntry.data, region);
				user.restBounds = terrain.getBounds();
				user.isLayoutDirty = true;
				this.#isLayoutDirty = true;
			}
			else {
				terrain.updateWeights(dataEntry.data, region);
			}
		}
		this.#isProbeDirty = true;
	}

	//==============================================================================
	// 지형 자료를 통째로 바꿔 끼우기. (SceneObject3D.setTerrainData 가 부른다)
	//==============================================================================
	/**
	 * @param { object } record - 물체의 상태.
	 * @param { TerrainData } terrainData - 새 지형 자료.
	 * @returns { boolean } 바꿨으면 true.
	 * @private
	 */
	replaceTerrainData(record, terrainData) {
		if (record.terrain === null || record.terrain.getDataEntry().data.getLayerCount() !== terrainData.getLayerCount()) {
			return false;
		}
		const dataEntry = record.terrain.getDataEntry();
		dataEntry.data = terrainData;
		dataEntry.isEdited = true;
		dataEntry.heightRevision += 1;
		for (const user of this.#recordList) {
			if (user.terrain !== null && user.terrain.getDataEntry() === dataEntry) {
				user.terrain.rebuildTerrain();
				user.restBounds = user.terrain.getTerrain().getBounds();
				user.isLayoutDirty = true;
			}
		}
		this.#isLayoutDirty = true;
		this.#isProbeDirty = true;
		return true;
	}

	//==============================================================================
	// 충돌과 길 찾기가 읽을 물체들. (문서의 차례, 프리팹 안의 것은 놓은 물체 바로 뒤, 위층의 SceneColliderReader3D 가 읽는다)
	//==============================================================================
	/**
	 * @returns { Array<object> } { object, data, worldMatrix, modelKey, terrain, foliage, root }. (worldMatrix 는 회전의 길이를 1 로 맞춘 자리, modelKey 는 걸린 모형의 열쇠, terrain 과 foliage 는 자료 표의 칸 { key, data, heightRevision }, root 는 이 물체를 품은 프리팹을 놓은 물체의 값)
	 * @private
	 */
	readCollisionRecords() {
		this.refreshLayout();
		return this.#recordList.map((record) => ({
			object: record.object,
			data: record.data,
			worldMatrix: record.collisionMatrix,
			modelKey: record.modelEntry !== null ? record.sourceKey : "",
			terrain: record.terrain !== null ? record.terrain.getDataEntry() : null,
			foliage: record.foliage !== null ? record.foliage.getDataEntry() : null,
			root: record.root !== null ? record.root.data : null,
		}));
	}

	//==============================================================================
	// 모형의 기본 자세의 꼭짓점과 세모. (모형 좌표, 위층의 SceneColliderReader3D 가 읽는다)
	//==============================================================================
	/**
	 * @param { string } modelKey - readCollisionRecords 의 modelKey.
	 * @returns { { positions: Float32Array, indices: Uint32Array } } 드로어블을 모두 이은 것.
	 * @private
	 */
	readCollisionModel(modelKey) {
		return readModelVertices(this.#readRestModel(this.#modelTable.get(modelKey)));
	}

	//==============================================================================
	// 고친 뿌리기 자료를 경계에 옮기기. (그리기는 자료의 바뀐 칸을 프레임마다 스스로 올린다, SceneObject3D 가 부른다)
	//==============================================================================
	/**
	 * @param { object } record - 물체의 상태.
	 * @private
	 */
	updateObjectFoliage(record) {
		if (record.foliage === null) {
			return;
		}
		const dataEntry = record.foliage.getDataEntry();
		dataEntry.isEdited = true;
		for (const user of this.#recordList) {
			if (user.foliage !== null && user.foliage.getDataEntry() === dataEntry) {
				user.restBounds = user.foliage.readBounds();
				user.isLayoutDirty = true;
				this.#isLayoutDirty = true;
			}
		}
		this.#isProbeDirty = true;
	}

	//==============================================================================
	// 뿌리기를 심는 면의 물체. (프리팹 안에서는 그 프리팹 안의 이름이다)
	//==============================================================================
	#findSurfaceRecord(record) {
		const surfaceName = isGiven(record.data.foliage) ? record.data.foliage.surface : undefined;
		return isGiven(surfaceName) ? this.#findRecord(surfaceName) : null;
	}

	//==============================================================================
	// 뿌리기를 심을 면 짓기. (SceneObject3D 가 부른다)
	//==============================================================================
	/**
	 * @param { object } record - 물체의 상태.
	 * @returns { Function | null } 뿌리기의 좌표로 읽는 면. (없으면 null)
	 * @private
	 */
	createObjectFoliageSurface(record) {
		this.refreshLayout();
		const surfaceRecord = record.foliage !== null ? this.#findSurfaceRecord(record) : null;
		if (surfaceRecord === null) {
			return null;
		}
		const origin = record.worldMatrix.getElements();
		if (surfaceRecord.terrain !== null) {
			const surfaceOrigin = surfaceRecord.worldMatrix.getElements();
			const [offsetX, offsetY, offsetZ] = [12, 13, 14].map((index) => origin[index] - surfaceOrigin[index]);
			const readSurface = createSurfaceReader(surfaceRecord.terrain.getDataEntry().data);
			if (offsetX === 0 && offsetY === 0 && offsetZ === 0) {
				return readSurface;
			}
			return (x, z, layerIndex) => {
				const point = readSurface(x + offsetX, z + offsetZ, layerIndex);
				return point !== null ? { height: point.height - offsetY, normal: point.normal, layerWeight: point.layerWeight } : null;
			};
		}
		const trianglesList = this.#readObjectTriangles(surfaceRecord, origin);
		return trianglesList.length > 0 ? createTriangleSurface(trianglesList) : null;
	}

	//==============================================================================
	// 물체의 도형과 모형의 세모들. (프리팹이면 안의 것까지, origin 이 놓인 자리를 원점으로)
	//==============================================================================
	#readObjectTriangles(record, origin) {
		const trianglesList = [];
		for (const part of [record, ...record.partList]) {
			const matrix = Matrix4.createTranslation(-origin[12], -origin[13], -origin[14]);
			matrix.multiply(part.modelMatrix);
			if (part.mesh !== null) {
				const { positions, indices } = createSceneGeometry(part.data.mesh);
				trianglesList.push(transformTriangles(positions, indices, matrix.getElements()));
			}
			else if (part.model !== null) {
				trianglesList.push(...readModelTriangles(this.#readDrawnModel(part), matrix.getElements()));
			}
		}
		return trianglesList;
	}

	//==============================================================================
	// 물체의 아래와 속에 든 심은 것 찾기. (SceneObject3D 가 부른다)
	//==============================================================================
	/**
	 * @param { object } record - 뿌리기 물체의 상태.
	 * @param { object } target - 볼 물체의 상태.
	 * @param { object } options - FoliageData.findInstancesUnderTriangles 의 값.
	 * @param { Array<number> | null } typeIndexes
	 * @returns { Array<number> } 번호들.
	 * @private
	 */
	findObjectFoliageUnder(record, target, options, typeIndexes) {
		this.refreshLayout();
		if (record.foliage === null) {
			return [];
		}
		// 드로어블을 하나로 이어야 여러 드로어블로 나뉜 닫힌 모형의 속을 가릴 수 있다.
		const trianglesList = this.#readObjectTriangles(target, record.worldMatrix.getElements());
		const triangles = new System.Float64Array(trianglesList.reduce((length, list) => length + list.length, 0));
		let offset = 0;
		for (const list of trianglesList) {
			triangles.set(list, offset);
			offset += list.length;
		}
		return record.foliage.getDataEntry().data.findInstancesUnderTriangles(triangles, options, typeIndexes);
	}

	//==============================================================================
	// 심은 것을 땅에 다시 붙이기. (SceneObject3D 가 부른다)
	//==============================================================================
	/**
	 * @param { object } record - 물체의 상태.
	 * @param { object | null | undefined } region - 바뀐 지형 높이의 네모. (null 이면 하지 않는다, undefined 면 모두)
	 * @returns { object | null } 바뀐 것.
	 * @private
	 */
	snapObjectFoliage(record, region) {
		const surface = region !== null ? this.createObjectFoliageSurface(record) : null;
		if (surface === null) {
			return null;
		}
		const surfaceRecord = this.#findSurfaceRecord(record);
		let area = null;
		if (region !== undefined && surfaceRecord.terrain !== null) {
			const origin = record.worldMatrix.getElements();
			const surfaceOrigin = surfaceRecord.worldMatrix.getElements();
			area = FoliageData.readTerrainArea(surfaceRecord.terrain.getDataEntry().data, region);
			area.x -= origin[12] - surfaceOrigin[12];
			area.z -= origin[14] - surfaceOrigin[14];
		}
		const change = record.foliage.getDataEntry().data.snapToSurface(surface, area);
		if (change !== null) {
			this.updateObjectFoliage(record);
		}
		return change;
	}

	//==============================================================================
	// 클립이 지나는 자리의 상자. (클립을 고르게 나눈 자세마다 재어 두른다, 모형 파일마다 클립 이름으로 기억한다)
	//==============================================================================
	#readMotionBounds(record) {
		const modelEntry = record.modelEntry;
		const clipName = record.clipName;
		if (modelEntry === null || clipName === null) {
			return null;
		}
		// 되풀이하지 않는 클립은 끝 자세로 멈추므로 끝까지 잰다.
		const isLoop = record.data.animation.isLoop !== false;
		const boundsKey = `${clipName}\n${isLoop}`;
		let motionBounds = modelEntry.motionBoundsTable.get(boundsKey);
		if (motionBounds === undefined) {
			motionBounds = null;
			const source = modelEntry.source;
			const clip = source.getAnimationList().find((animation) => animation.name === clipName);
			source.playAnimation(clipName, 0);
			source.setAnimationLoop(isLoop);
			for (let sampleIndex = 0; sampleIndex < MOTION_SAMPLE_COUNT + (isLoop ? 0 : 1); ++sampleIndex) {
				source.setAnimationTime(clip.duration * sampleIndex / MOTION_SAMPLE_COUNT);
				source.update(0);
				motionBounds = uniteBounds(motionBounds, readSkinnedBounds(source));
			}
			modelEntry.motionBoundsTable.set(boundsKey, motionBounds);
		}
		return motionBounds;
	}

	//==============================================================================
	// 문서의 목록 읽기. (없으면 빈 배열)
	//==============================================================================
	#readList(name) {
		const list = this.#data[name];
		return isGiven(list) ? list : [];
	}

	//==============================================================================
	// 문서의 맨 위 칸 하나 쓰기. (undefined 면 지운다)
	//==============================================================================
	#writeDataValue(name, value) {
		if (value === undefined) {
			delete this.#data[name];
			return;
		}
		this.#data[name] = value;
	}

	//==============================================================================
	// 구역의 값 읽기. (적지 않았으면 빈 객체)
	//==============================================================================
	#readSection(section) {
		const value = this.#data[section];
		return isGiven(value) ? value : EMPTY_RECORD;
	}

	//==============================================================================
	// 켠 구역의 값 읽기. (적지 않았거나 isEnabled 가 false 면 null)
	//==============================================================================
	#readEnabledSection(section) {
		const value = this.#data[section];
		return isGiven(value) && value.isEnabled !== false ? value : null;
	}

	//==============================================================================
	// 물체의 상태 찾기.
	//==============================================================================
	#findRecord(name) {
		const record = this.#recordTable.get(name);
		return record !== undefined ? record : null;
	}

	//==============================================================================
	// 재질의 값 찾기. (씬의 재질, 없으면 프리팹의 재질, 그것도 없으면 null)
	//==============================================================================
	#findMaterial(name) {
		const material = this.#readList("materials").find((entry) => entry.name === name);
		if (material !== undefined) {
			return material;
		}
		const prefabMaterial = this.#prefabMaterialTable.get(name);
		return prefabMaterial !== undefined ? prefabMaterial : null;
	}

	//==============================================================================
	// 씬 문서에 적힌 물체인지 살피기. (프리팹 안의 물체는 읽기만 한다)
	//==============================================================================
	#checkDocumentRecord(record) {
		if (record.root !== null) {
			throw new SceneError3D("prefabReadOnly", `Scene3D: 프리팹 안의 물체 "${record.data.name}" 은(는) 고치지 못한다. (원본 파일 ${record.root.data.prefab} 을(를) 고친다)`, { nameList: [record.data.name], pathList: [record.root.data.prefab] });
		}
	}

	//==============================================================================
	// 물체의 상태 짓기.
	//==============================================================================
	#createRecord(data) {
		this.#recordSerial += 1;
		const record = {
			data: data,
			serial: this.#recordSerial,
			object: null,
			sourceKey: "", // 지금 걸린 모형이나 도형. (문서와 다르면 다시 읽는다)
			modelEntry: null,
			model: null,
			isModelTaken: false, // 게임이 모형을 꺼내 갔는지. (제 인스턴스로 그린다)
			isOrderFixed: false, // 그리는 차례를 지켜야 하는지. (다른 물체와 메시를 나눠 쓰지 않는다)
			meshEntry: null,
			mesh: null,
			terrain: null, // 지형이면 SceneTerrain.
			foliage: null, // 뿌리기면 SceneFoliage.
			restBounds: null, // 기본 자세의 상자. (모형 좌표)
			options: EMPTY_RECORD, // 기본 도형의 그리기 꼴.
			drawableOptionsList: [], // 모형의 드로어블마다의 꼴.
			hiddenDrawableSet: null, // 숨긴 드로어블. (없으면 null)
			isShadowCaster: true,
			time: 0,
			clipName: null, // 돌릴 클립. (없으면 기본 자세)
			clipDuration: 0, // 돌릴 클립의 길이.
			appliedClipName: null, // 모형에 건 클립.
			isPoseDirty: true,
			worldMatrix: Matrix4.createIdentity(),
			collisionMatrix: Matrix4.createIdentity(),
			modelMatrix: Matrix4.createIdentity(),
			worldBounds: null,
			worldMotionBounds: null,
			isShown: true,
			isLayoutDirty: true, // 월드 행렬과 경계를 다시 셈할지.
			isLayoutChanged: false, // 마지막 셈에서 바뀌었는지. (딸린 물체도 다시 셈한다)
			layoutSerial: 0,
			isRemoved: false,
			root: null, // 이 물체를 품은 프리팹을 놓은 문서의 물체. (문서의 물체면 null)
			partName: "", // 놓은 물체에서 본 이름. ("가지/잎", 문서의 물체면 빈 글)
			partParentName: "", // 놓은 물체에서 본 부모의 이름. (놓은 물체에 바로 달렸으면 빈 글)
			partSurfaceName: "", // 놓은 물체에서 본, 뿌리기를 심는 면의 이름. (뿌리기가 아니면 빈 글)
			partList: [], // 프리팹 안의 물체. (안의 프리팹까지 그리는 차례로, #recordList 에서 이 물체 바로 뒤에 있다)
			prefabKey: "", // 지금 펼친 프리팹. (문서와 다르면 다시 펼친다)
			prefabFileList: [], // 펼치며 읽은 프리팹 파일. (안의 프리팹까지)
			isStreamedOut: null, // 멀어서 안쪽을 읽지 않을지. (null 이면 아직 정하지 않았다)
			isStreamingFailed: false, // 안쪽을 읽지 못했는지. (멀어졌다 다시 가까워지면 다시 읽는다)
		};
		record.object = new SceneObject3D(this, record);
		record.time = isGiven(data.animation) && isGiven(data.animation.time) ? data.animation.time : 0;
		return record;
	}

	//==============================================================================
	// 물체의 값 살피기. (꼴, 재질의 이름, 부모, 재질과 부모는 바뀐 것만 살핀다)
	//==============================================================================
	/**
	 * @param { Iterable<{ data: object, previousData: object | null }> } changeList - 새 값과 앞의 값. (새 물체면 null)
	 * @param { Map<string, object> } dataTable - 이름 → 새 값.
	 * @private
	 */
	#checkObjects(changeList, dataTable) {
		let materialNameSet = null;
		const parentChangedList = [];
		for (const { data, previousData } of changeList) {
			checkSceneObject(data, `물체 "${data.name}"`);
			if (previousData === null || data.material !== previousData.material || data.drawableMaterials !== previousData.drawableMaterials || data.foliage !== previousData.foliage) {
				materialNameSet = materialNameSet !== null ? materialNameSet : new System.Set(this.getMaterialNameList());
				for (const materialName of readObjectMaterialNames(data)) {
					if (!materialNameSet.has(materialName)) {
						throw new SceneError3D("materialMissing", `Scene3D: 물체 "${data.name}" 의 재질 "${materialName}" 이(가) 없다. 재질을 먼저 짓는다.`, { nameList: [materialName], pathList: [`objects "${data.name}"`] });
					}
				}
			}
			if (isGiven(data.parent) && (previousData === null || data.parent !== previousData.parent)) {
				parentChangedList.push(data);
			}
		}
		checkSceneParents(parentChangedList, (name) => {
			const data = dataTable.get(name);
			if (data !== undefined) {
				return data;
			}
			const record = this.#recordTable.get(name);
			return record !== undefined && record.root === null ? record.data : undefined; // 프리팹 안의 물체는 파일이 바뀌면 사라질 수 있어 부모가 되지 못한다.
		});
	}

	//==============================================================================
	// 물체의 값 바꾸기. (자세와 배치를 다시 셈하게 한다)
	//==============================================================================
	#replaceObjectData(record, nextData) {
		const { animation: previousAnimation, morphWeights: previousMorphWeights } = record.data;
		if (record.data.prefab !== nextData.prefab || record.data.streaming !== nextData.streaming) {
			record.isStreamingFailed = false; // 고친 값으로 다시 읽어 본다.
		}
		record.data = nextData;
		this.#isObjectListDirty = true;
		const animation = nextData.animation;
		if (previousAnimation !== animation && !isSameSceneValue(previousAnimation, animation)) {
			record.time = isGiven(animation) && isGiven(animation.time) ? animation.time : 0;
			this.#refreshClip(record);
			record.isPoseDirty = true;
		}
		if (previousMorphWeights !== nextData.morphWeights) {
			record.isPoseDirty = true;
		}
		record.isLayoutDirty = true;
		this.#isLayoutDirty = true;
		this.#isProbeDirty = true;
	}

	//==============================================================================
	// 재질의 문서 바꾸기. (없던 이름이면 뒤에 더한다)
	//==============================================================================
	#replaceMaterialData(name, material) {
		const materials = this.#readList("materials");
		this.#data.materials = materials.some((entry) => entry.name === name) ? materials.map((entry) => entry.name === name ? material : entry) : [...materials, material];
	}

	//==============================================================================
	// 돌아간 클립의 시각을 문서에 적기. (돌지 않은 물체는 그대로)
	//==============================================================================
	#writeAnimationTime(record) {
		const animation = record.data.animation;
		if (!isGiven(animation) || record.time === (isGiven(animation.time) ? animation.time : 0)) {
			return;
		}
		animation.time = record.time;
	}

	//==============================================================================
	// 돌릴 클립 고르기. (이름을 적지 않으면 첫 클립, 모형에 없는 이름이면 알리고 기본 자세)
	//==============================================================================
	#refreshClip(record) {
		const animation = record.data.animation;
		record.clipName = null;
		record.clipDuration = 0;
		if (!isGiven(animation) || record.model === null) {
			return;
		}
		const nameList = record.model.getAnimationNameList();
		const clipName = isGiven(animation.clip) ? animation.clip : nameList[0];
		if (clipName === undefined) {
			return;
		}
		if (nameList.includes(clipName)) {
			record.clipName = clipName;
			record.clipDuration = record.model.getAnimationList()[nameList.lastIndexOf(clipName)].duration;
			return;
		}
		System.console.warn(`Scene3D: 물체 "${record.data.name}" 의 모형에 클립 "${animation.clip}" 이(가) 없습니다. (있는 것: ${nameList.join(", ")})`);
	}

	//==============================================================================
	// 파일을 읽는 일 맡기기. (부른 차례대로 하나씩, 지웠거나 컨텍스트를 잃어 헛일이 된 것은 조용히 끝낸다)
	//==============================================================================
	#enqueue(task, isStreaming = false) {
		this.#pendingTaskCount += 1;
		this.#streamingTaskCount += isStreaming ? 1 : 0;
		const promise = this.#taskPromise.then(async () => {
			try {
				if (!this.#isDestroyed && !this.#isContextLost) {
					await task(this.#resourceSerial);
				}
			}
			catch (error) {
				if (error !== STALE_TASK) {
					throw error;
				}
			}
			finally {
				for (const modelEntry of this.#modelTable.values()) {
					modelEntry.bytes = null; // 그림을 다 풀었으면 파일을 쥐고 있지 않는다. (다시 쓸 때 다시 읽는다)
				}
				this.#pendingTaskCount -= 1;
				this.#streamingTaskCount -= isStreaming ? 1 : 0;
				if (this.#pendingTaskCount === 0) {
					this.#releaseRetiredTextures();
				}
			}
		});
		this.#taskPromise = promise.catch(() => {});
		return promise;
	}

	//==============================================================================
	// 읽는 사이 헛일이 됐는지 보기. (지웠거나 컨텍스트를 잃었으면 던져 그 일을 끝낸다)
	//==============================================================================
	#checkSerial(serial, dispose = null) {
		if (serial === this.#resourceSerial) {
			return;
		}
		if (dispose !== null) {
			dispose();
		}
		throw STALE_TASK;
	}

	//==============================================================================
	// 파일의 번호. (다시 받을 때마다 오른다)
	//==============================================================================
	#readFileRevision(path) {
		const revision = this.#fileRevisionTable.get(joinScenePath("", path));
		return revision !== undefined ? revision : 0;
	}

	//==============================================================================
	// 파일 읽기. (받아 둔 것, 읽기 시작한 것, 읽는 함수의 차례)
	//==============================================================================
	async #readBytes(path) {
		const key = joinScenePath("", path);
		const givenBytes = this.#givenFileTable.get(key);
		if (givenBytes !== undefined) {
			return givenBytes;
		}
		const fetchedPromise = this.#fetchedFileTable.get(key);
		if (fetchedPromise !== undefined) {
			this.#fetchedFileTable.delete(key);
			return fetchedPromise;
		}
		if (this.#readFile === null) {
			throw new SceneError3D("fileUnreadable", `Scene3D: 파일 ${key} 을(를) 읽을 함수가 없다. (생성의 readFile 이나 setFileBytes)`, { pathList: [key] });
		}
		return readFileBytes(await this.#readFile(key), key);
	}

	//==============================================================================
	// 물체들이 쓰는 파일을 한꺼번에 읽기 시작하기. (짓는 차례는 하나씩이라 받는 것을 앞당긴다, 이미 올린 모형과 재질은 다시 읽지 않는다)
	//==============================================================================
	#startFetching(recordList, filePathList) {
		if (this.#readFile === null) {
			return;
		}
		const pathSet = new System.Set(filePathList);
		for (const record of recordList) {
			if (isGiven(record.data.model) && !this.#modelTable.has(this.#readSourceKey(record))) {
				pathSet.add(record.data.model);
			}
			if (isGiven(record.data.prefab) && !this.#isStreamedOut(record) && !this.#prefabTable.has(joinScenePath("", record.data.prefab))) {
				pathSet.add(record.data.prefab);
			}
			if (isGiven(record.data.terrain) && record.terrain === null) {
				if (!this.#fieldDataTable.has(this.#readTerrainDataKey(record.data.terrain.file))) {
					pathSet.add(record.data.terrain.file);
				}
				for (const layer of readTerrainLayers(record.data.terrain)) {
					TERRAIN_LAYER_TEXTURE_NAME_LIST.filter((name) => isGiven(layer[name])).forEach((name) => pathSet.add(layer[name]));
				}
			}
			if (isGiven(record.data.foliage) && record.foliage === null) {
				if (!this.#fieldDataTable.has(this.#readFoliageDataKey(record.data.foliage.file))) {
					pathSet.add(record.data.foliage.file);
				}
				for (const level of readFoliageTypes(record.data.foliage).flatMap(readFoliageLevels)) {
					if (isGiven(level.model) && !this.#modelTable.has(this.#readFoliageModelKey(level.model))) {
						pathSet.add(level.model);
					}
				}
			}
		}
		const usedMaterialNameSet = new System.Set(recordList.flatMap((record) => readObjectMaterialNames(record.data)));
		for (const material of [...this.#readList("materials"), ...this.#prefabMaterialTable.values()]) {
			if (usedMaterialNameSet.has(material.name) && !this.#materialTable.has(material.name)) {
				readMaterialTextureEntries(material).forEach((entry) => pathSet.add(entry.file));
			}
		}
		for (const path of pathSet) {
			const key = joinScenePath("", path);
			if (this.#givenFileTable.has(key) || this.#fetchedFileTable.has(key)) {
				continue;
			}
			const promise = (async () => readFileBytes(await this.#readFile(key), key))();
			promise.catch(() => {}); // 오류는 그 파일을 쓰는 일이 알린다.
			this.#fetchedFileTable.set(key, promise);
		}
	}

	//==============================================================================
	// GPU 자원의 칸 비우기.
	//==============================================================================
	#clearResourceFields() {
		this.#renderer = null;
		this.#postProcess = null;
		this.#appliedPostProcess = null;
		this.#colorLookupFile = null;
		this.#colorLookupTexture = null;
		this.#screenOutline = null;
		this.#appliedScreenOutline = null;
		this.#shadowMap = null;
		this.#appliedShadow = null;
		this.#shadowAtlas = null;
		this.#appliedShadowAtlas = null;
		this.#environmentMap = null;
		this.#environmentKey = "";
		this.#rampTextureEntry = null;
		this.#lightmapBake = null;
		this.#lightProbes = null;
		this.#reflectionProbes = null;
		this.#attachedProbeList = [];
		this.#reflectionProbeResolution = 0;
		this.#isProbeDirty = false;
		this.#textureTable = new System.Map();
		this.#materialTable = new System.Map();
		this.#retiredTextureEntryList = [];
		this.#toonMaterialTable = new System.Map();
		this.#modelTable = new System.Map();
		this.#meshTable = new System.Map();
		this.#loadingSourceSet = new System.Set();
		this.#meshMaterialTable = new System.Map();
		this.#isLayoutDirty = true;
		this.#casterBounds = null;
		this.#sceneBounds = null;
	}

	//==============================================================================
	// 렌더러 짓기. (문서의 파일 없는 값까지 건다)
	//==============================================================================
	#createRenderer() {
		this.#renderer = new ToonRenderer(this.#webGL2RenderingContext, { colorSpace: this.#colorSpace, ownerName: "Scene3D" });
		for (const view of this.#viewSet) {
			view.setRenderer(this.#renderer);
		}
	}

	//==============================================================================
	// 문서대로 모두 짓기. (읽은 뒤와 컨텍스트를 되살린 뒤)
	// - 되살린 뒤에는 짓지 못한 구역과 물체만 알리고 나머지는 이어 짓는다. (컨텍스트를 잃은 동안 고친 값은 파일을 읽어 보지 못했다)
	//==============================================================================
	async #buildResources(serial, isRestored) {
		const build = async (label, task) => {
			try {
				await task();
			}
			catch (error) {
				if (!isRestored || error === STALE_TASK) {
					throw error;
				}
				System.console.error(`Scene3D: 컨텍스트를 되살린 뒤 ${label} 을(를) 다시 짓지 못했습니다.`, error);
			}
		};
		const environment = this.#readSection(SceneSection3D.environment);
		this.#stalePrefabFileSet.forEach((file) => this.#forgetPrefab(file));
		this.#stalePrefabFileSet.clear();
		this.#startFetching(this.#recordList, isGiven(environment.file) ? [environment.file] : []);
		try {
			for (const section of System.Object.values(SceneSection3D)) {
				this.#applySection(section);
				if (this.#isSectionLoadNeeded(section)) {
					await build(`구역 ${section}`, () => this.#loadSection(section, serial));
				}
			}
			for (const record of this.#recordList.slice()) {
				await build(`물체 "${record.data.name}"`, () => this.#syncObjects([record], serial));
			}
		}
		finally {
			this.#fetchedFileTable.clear();
		}
	}

	//==============================================================================
	// GPU 자원 모두 놓기. (지울 때와 컨텍스트를 잃을 때, 문서는 그대로)
	//==============================================================================
	#releaseResources() {
		this.#resourceSerial += 1;
		this.#fetchedFileTable.clear();
		const renderer = this.#renderer;
		if (renderer === null) {
			return;
		}
		this.#queue.clear();
		this.#queue.setPostProcess(null);
		this.#queue.setScreenOutline(null);
		for (const record of this.#recordList) {
			this.#releaseRecordSource(record);
		}
		for (const source of System.Array.from(this.#loadingSourceSet)) {
			this.#releaseSource(source);
		}
		for (const name of System.Array.from(this.#materialTable.keys())) {
			this.#deleteMaterialEntry(name);
		}
		for (const toonMaterial of this.#toonMaterialTable.values()) {
			renderer.deleteMaterial(toonMaterial);
		}
		for (const modelEntry of System.Array.from(this.#modelTable.values())) {
			this.#deleteModelEntry(modelEntry);
		}
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		lightEnvironment.setEnvironmentMap(null);
		lightEnvironment.setLightmaps([]);
		lightEnvironment.setLightProbes(null);
		lightEnvironment.setReflectionProbes(null);
		renderer.setShadow(null);
		renderer.setLocalShadows(null);
		renderer.getLightSet().getLightResponse().setRampTexture(null);
		this.#deletePostProcess();
		for (const resource of [this.#screenOutline, this.#shadowMap, this.#shadowAtlas, this.#environmentMap, this.#lightmapBake, this.#lightProbes, this.#reflectionProbes]) {
			if (resource !== null) {
				resource.destroy();
			}
		}
		for (const textureEntry of this.#textureTable.values()) {
			renderer.deleteTexture(textureEntry.texture);
		}
		renderer.destroy();
		this.#clearResourceFields();
	}

	//==============================================================================
	// 되살아난 컨텍스트에 다시 짓기.
	//==============================================================================
	#restoreResources() {
		if (this.#isDestroyed) {
			return;
		}
		this.#isContextLost = false;
		this.#createRenderer();
		this.#enqueue((serial) => this.#buildResources(serial, true)).catch((error) => {
			System.console.error("Scene3D: 컨텍스트를 되살린 뒤 씬을 다시 짓지 못했습니다.", error);
		});
	}

	//==============================================================================
	// 나눠 읽기의 거리를 재는 자리. (정한 것이 없으면 카메라의 눈, 아직 그리지 않은 씬은 문서의 카메라)
	//==============================================================================
	#readStreamingOrigins() {
		if (this.#streamingOriginList !== null) {
			return this.#streamingOriginList;
		}
		const settings = this.#readActiveCamera();
		if (settings !== null) {
			this.#applyCamera(settings, this.#camera.getAspectRatio(), true);
		}
		return [this.#camera.getEyePosition().toArray()];
	}

	//==============================================================================
	// 나눠 읽는 물체의 구역 상자. (월드)
	//==============================================================================
	#readStreamingBounds(record) {
		const { center, size } = record.data.streaming;
		const middle = isGiven(center) ? center : [0, 0, 0];
		const halfSize = isGiven(size) ? size.map((length) => length * 0.5) : [0, 0, 0];
		return transformBounds({ minimum: middle.map((value, axis) => value - halfSize[axis]), maximum: middle.map((value, axis) => value + halfSize[axis]) }, record.worldMatrix);
	}

	//==============================================================================
	// 나눠 읽기의 거리를 잴 때 카메라를 맞출 상자. (구역은 안쪽 대신 구역 상자로 센다. 안쪽으로 세면 읽을 때마다 카메라가 물러나 읽기와 내려놓기가 되풀이된다)
	//==============================================================================
	#readStreamingFitBounds(targetRecord) {
		const zoneRecord = targetRecord !== null && targetRecord.root !== null ? targetRecord.root : targetRecord;
		if (zoneRecord !== null) {
			return isGiven(zoneRecord.data.streaming) ? this.#readStreamingBounds(zoneRecord) : targetRecord.worldMotionBounds;
		}
		let bounds = null;
		for (const record of this.#recordList) {
			if (record.root === null && isGiven(record.data.streaming)) {
				bounds = uniteBounds(bounds, this.#readStreamingBounds(record));
			}
			else if (record.isShown && record.partList.length === 0 && !(record.root !== null && isGiven(record.root.data.streaming))) {
				bounds = uniteBounds(bounds, record.worldMotionBounds);
			}
		}
		return bounds;
	}

	//==============================================================================
	// 물체의 구역까지의 거리.
	//==============================================================================
	#readStreamingDistance(record, originList) {
		this.refreshLayout();
		const bounds = this.#readStreamingBounds(record);
		return System.Math.min(...originList.map((position) => readBoundsDistance(bounds, position)));
	}

	//==============================================================================
	// 멀어서 안쪽을 읽지 않을 물체인지. (아직 정하지 않은 것은 지금 거리로 정한다)
	//==============================================================================
	#isStreamedOut(record) {
		if (record.root !== null || !isGiven(record.data.streaming)) {
			record.isStreamedOut = null;
			return false;
		}
		if (record.isStreamedOut === null) {
			record.isStreamedOut = this.#isStreamingEnabled && this.#readStreamingDistance(record, this.#readStreamingOrigins()) > record.data.streaming.loadDistance;
		}
		return record.isStreamedOut;
	}

	//==============================================================================
	// 읽거나 내려놓을 물체들. (내려놓을 것이 먼저, 그다음 가까운 차례)
	//==============================================================================
	#listStreamingChanges() {
		const recordList = this.#recordList.filter((record) => record.root === null && isGiven(record.data.streaming));
		if (recordList.length === 0) {
			return [];
		}
		const originList = this.#isStreamingEnabled ? this.#readStreamingOrigins() : [];
		const changeList = [];
		for (const record of recordList) {
			const { loadDistance, unloadDistance } = record.data.streaming;
			const distance = this.#isStreamingEnabled ? this.#readStreamingDistance(record, originList) : 0;
			const isLoaded = record.prefabKey !== "";
			if (distance > (isGiven(unloadDistance) ? unloadDistance : loadDistance * STREAMING_UNLOAD_RATIO)) {
				record.isStreamingFailed = false;
				if (isLoaded || record.partList.length > 0) {
					changeList.push({ record: record, isStreamedOut: true, distance: -1 });
				}
			}
			else if (!isLoaded && !record.isStreamingFailed && distance <= loadDistance) {
				changeList.push({ record: record, isStreamedOut: false, distance: distance });
			}
		}
		return changeList.sort((first, second) => first.distance - second.distance);
	}

	//==============================================================================
	// 나눠 읽기 한 걸음. (한 번에 하나씩, 다른 고침이 줄에 서 있으면 그 뒤에)
	//==============================================================================
	#updateStreaming() {
		if (this.#isDestroyed || this.#isContextLost || this.#pendingTaskCount > 0) {
			return;
		}
		const [change] = this.#listStreamingChanges();
		if (change === undefined) {
			return;
		}
		const { record, isStreamedOut } = change;
		record.isStreamedOut = isStreamedOut;
		this.#enqueue(async (serial) => {
			this.#streamingSliceTime = System.performance.now();
			try {
				await this.#syncObjects([record], serial);
				if (isStreamedOut) {
					this.#releaseUnusedPrefabs();
				}
			}
			catch (error) {
				if (error !== STALE_TASK) {
					record.isStreamingFailed = true;
					record.isStreamedOut = true;
					this.#releaseUnusedPrefabs();
				}
				throw error;
			}
			finally {
				this.#streamingSliceTime = 0;
			}
		}, true).catch((error) => {
			System.console.error(`Scene3D: 물체 "${record.data.name}" 의 구역을 읽지 못했습니다.`, error);
		});
	}

	//==============================================================================
	// 아무도 쓰지 않는 프리팹의 문서와 재질 놓기. (구역을 내려놓은 뒤, 재질이 쥔 텍스처까지)
	//==============================================================================
	#releaseUnusedPrefabs() {
		const usedFileSet = new System.Set(this.#recordList.flatMap((record) => record.prefabFileList));
		for (const [file, prefab] of [...this.#prefabTable]) {
			if (!usedFileSet.has(file)) {
				this.#forgetPrefab(file);
				prefab.materials.forEach((material) => this.#deleteMaterialEntry(material.name));
			}
		}
	}

	//==============================================================================
	// 구역의 값을 엔진 객체에 걸기. (파일을 읽어야 하는 것은 앞의 것을 그대로 두고 값만)
	//==============================================================================
	#applySection(section) {
		const renderer = this.#renderer;
		if (renderer === null) {
			return;
		}
		this.#isProbeDirty = true;
		const lightSet = renderer.getLightSet();
		switch (section) {
			case SceneSection3D.light:
			case SceneSection3D.fog: {
				applyLightSettings(lightSet, this.#readSection(SceneSection3D.light), this.#data.fog, this.#objectLightList);
				return;
			}
			case SceneSection3D.environment: {
				this.#applyEnvironment();
				return;
			}
			case SceneSection3D.toon: {
				const rampSettings = this.#readSection(SceneSection3D.toon).rampTexture;
				if (!isGiven(rampSettings) && this.#rampTextureEntry !== null) {
					applyToonSettings(renderer, this.#readSection(SceneSection3D.toon), null);
					this.#releaseTexture(this.#rampTextureEntry);
					this.#rampTextureEntry = null;
					return;
				}
				applyToonSettings(renderer, this.#readSection(SceneSection3D.toon), this.#rampTextureEntry !== null ? this.#rampTextureEntry.texture : null);
				return;
			}
			case SceneSection3D.hairShadow: {
				this.#queue.setHairShadow(isGiven(this.#data.hairShadow) ? this.#data.hairShadow : null);
				return;
			}
			default: {
				// 후처리, 바깥선, 그림자는 그릴 때 문서와 견줘 짓고 건다. 구운 것은 읽은 뒤에 건다.
			}
		}
	}

	//==============================================================================
	// 구역이 파일을 읽어야 하는지. (지금 걸린 것과 문서가 다를 때)
	//==============================================================================
	#isSectionLoadNeeded(section) {
		switch (section) {
			case SceneSection3D.environment: {
				return this.#readEnvironmentKey() !== this.#environmentKey || this.#isReflectionProbeResolutionChanged();
			}
			case SceneSection3D.toon: {
				const rampSettings = this.#readSection(SceneSection3D.toon).rampTexture;
				return isGiven(rampSettings) && isGiven(rampSettings.file) && (this.#rampTextureEntry === null || this.#rampTextureEntry.key !== this.#readTextureKey(rampSettings.file, this.#readRampTextureOptions(rampSettings)));
			}
			case SceneSection3D.postProcess: {
				const key = this.#readColorLookupKey();
				return key !== "" && (this.#colorLookupFile === null || this.#colorLookupFile.key !== key);
			}
			case SceneSection3D.lightmap: {
				return isGiven(this.#data.lightmap) || this.#lightmapBake !== null;
			}
			case SceneSection3D.lightProbes: {
				return isGiven(this.#data.lightProbes) || this.#lightProbes !== null;
			}
			case SceneSection3D.reflectionProbes: {
				return this.#readList("reflectionProbes").length > 0 || this.#reflectionProbes !== null;
			}
			default: {
				return false;
			}
		}
	}

	//==============================================================================
	// 구역의 파일을 읽어 걸기.
	//==============================================================================
	async #loadSection(section, serial) {
		switch (section) {
			case SceneSection3D.environment: {
				await this.#loadEnvironment(serial);
				if (this.#isReflectionProbeResolutionChanged()) {
					await this.#loadReflectionProbes(serial);
				}
				return;
			}
			case SceneSection3D.toon: {
				await this.#loadRampTexture(serial);
				return;
			}
			case SceneSection3D.postProcess: {
				await this.#loadColorLookup(serial);
				return;
			}
			case SceneSection3D.lightmap: {
				await this.#loadLightmap(serial);
				return;
			}
			case SceneSection3D.lightProbes: {
				await this.#loadLightProbes(serial);
				return;
			}
			case SceneSection3D.reflectionProbes: {
				await this.#loadReflectionProbes(serial);
				return;
			}
			default: {
				throw new System.Error(`Scene3D: 파일이 없는 구역이다. (${section})`);
			}
		}
	}

	//==============================================================================
	// 환경맵의 원본 열쇠. (그림 파일, 여섯 면, 절차 하늘과 반사 해상도, 환경이 없으면 빈 글)
	//==============================================================================
	#readEnvironmentKey() {
		const settings = this.#readSection(SceneSection3D.environment);
		const resolution = isGiven(settings.reflectionResolution) ? settings.reflectionResolution : 0;
		if (isGiven(settings.file)) {
			return `file:${settings.file}|${resolution}`;
		}
		if (isGiven(settings.faceFiles)) {
			return `faces:${settings.faceFiles.join("|")}|${resolution}`;
		}
		return isGiven(settings.sky) ? `sky|${resolution}` : "";
	}

	//==============================================================================
	// 환경의 값 걸기. (절차 하늘과 환경 없음은 바로 짓고, 그림은 읽은 뒤에 바꾼다)
	//==============================================================================
	#applyEnvironment() {
		const settings = this.#readSection(SceneSection3D.environment);
		const key = this.#readEnvironmentKey();
		if (key !== this.#environmentKey && !isGiven(settings.file) && !isGiven(settings.faceFiles)) {
			const environmentMap = key !== "" ? EnvironmentMap.createFromSky(this.#webGL2RenderingContext, new ProceduralSky(), this.#readEnvironmentOptions()) : null;
			this.#replaceEnvironmentMap(environmentMap, key);
		}
		const environmentMap = this.#environmentMap;
		if (environmentMap !== null && environmentMap.getSky() !== null && isGiven(settings.sky)) {
			applySkySettings(environmentMap.getSky(), settings.sky);
		}
		applyEnvironmentSettings(this.#renderer.getLightSet().getLightEnvironment(), settings, environmentMap);
	}

	//==============================================================================
	// 환경맵을 지을 옵션.
	//==============================================================================
	#readEnvironmentOptions() {
		const resolution = this.#readSection(SceneSection3D.environment).reflectionResolution;
		return isGiven(resolution) ? { resolution: resolution } : {};
	}

	//==============================================================================
	// 환경맵 바꾸기. (앞의 것은 지운다)
	//==============================================================================
	#replaceEnvironmentMap(environmentMap, key) {
		const previousMap = this.#environmentMap;
		this.#environmentMap = environmentMap;
		this.#environmentKey = key;
		this.#renderer.getLightSet().getLightEnvironment().setEnvironmentMap(environmentMap);
		if (previousMap !== null) {
			previousMap.destroy();
		}
	}

	//==============================================================================
	// 환경 그림 읽기. (.hdr 은 HDR, 보통 그림은 정거 원통, 여섯 장은 큐브)
	//==============================================================================
	async #loadEnvironment(serial) {
		const key = this.#readEnvironmentKey();
		const settings = this.#readSection(SceneSection3D.environment);
		if (key === this.#environmentKey || (!isGiven(settings.file) && !isGiven(settings.faceFiles))) {
			return;
		}
		const options = this.#readEnvironmentOptions();
		let environmentMap = null;
		if (isGiven(settings.file)) {
			const bytes = await this.#readBytes(settings.file);
			if (isHdrFile(bytes)) {
				this.#checkSerial(serial);
				environmentMap = EnvironmentMap.createFromHdrImage(this.#webGL2RenderingContext, HdrImage.decode(bytes), options);
			}
			else {
				const image = await decodeImageBytes(bytes);
				this.#checkSerial(serial);
				environmentMap = EnvironmentMap.createFromImage(this.#webGL2RenderingContext, image, options);
			}
		}
		else {
			const imageList = [];
			for (const file of settings.faceFiles) {
				imageList.push(await decodeImageBytes(await this.#readBytes(file)));
			}
			this.#checkSerial(serial);
			environmentMap = EnvironmentMap.createFromCubeImages(this.#webGL2RenderingContext, imageList, options);
		}
		this.#replaceEnvironmentMap(environmentMap, key);
		this.#applyEnvironment();
	}

	//==============================================================================
	// 램프 텍스처를 올리는 꼴. (가장자리가 돌아 붙지 않게)
	//==============================================================================
	#readRampTextureOptions(rampSettings) {
		return { isMipmapped: false, isRepeated: false, isFiltered: rampSettings.isFiltered !== false };
	}

	//==============================================================================
	// 툰 램프 텍스처 읽기.
	//==============================================================================
	async #loadRampTexture(serial) {
		const rampSettings = this.#readSection(SceneSection3D.toon).rampTexture;
		if (!isGiven(rampSettings) || !isGiven(rampSettings.file)) {
			return;
		}
		const textureEntry = await this.#acquireTexture(rampSettings.file, this.#readRampTextureOptions(rampSettings), serial);
		const previousEntry = this.#rampTextureEntry;
		this.#rampTextureEntry = textureEntry;
		this.#applySection(SceneSection3D.toon);
		if (previousEntry !== null) {
			this.#releaseTexture(previousEntry);
		}
	}

	//==============================================================================
	// 색 표의 열쇠. (없으면 빈 글)
	//==============================================================================
	#readColorLookupKey() {
		const colorLookup = this.#readSection(SceneSection3D.postProcess).colorLookup;
		return isGiven(colorLookup) && isGiven(colorLookup.file) ? `${colorLookup.file}|${colorLookup.isBottomUp === true}` : "";
	}

	//==============================================================================
	// 색 표 읽기. (.cube 글이나 띠 그림)
	//==============================================================================
	async #loadColorLookup(serial) {
		const key = this.#readColorLookupKey();
		if (key === "") {
			return;
		}
		const settings = this.#readSection(SceneSection3D.postProcess).colorLookup;
		const bytes = await this.#readBytes(settings.file);
		const lookup = settings.file.toLowerCase().endsWith(".cube") ? readCubeColorLookup(new System.TextDecoder().decode(bytes)) : readStripColorLookup(readStraightPixels(this.#webGL2RenderingContext, await decodeImageBytes(bytes)), { isBottomUp: settings.isBottomUp === true });
		this.#checkSerial(serial);
		this.#colorLookupFile = { key: key, lookup: lookup };
		this.#deletePostProcess(); // 다음 그리기에서 새 색 표로 다시 짓는다.
	}

	//==============================================================================
	// 구운 라이트맵 읽기. (lightmap.json 과 그 폴더의 파일, 라이트 프로브를 따로 적지 않았으면 구운 폴더의 프로브도)
	//==============================================================================
	async #loadLightmap(serial) {
		const lightmapFile = this.#data.lightmap;
		let lightmapBake = null;
		if (isGiven(lightmapFile)) {
			const directory = readSceneDirectory(lightmapFile);
			const jsonText = new System.TextDecoder().decode(await this.#readBytes(lightmapFile));
			lightmapBake = await LightmapBake.createFromFiles(this.#webGL2RenderingContext, jsonText, (fileName) => this.#readBytes(joinScenePath(directory, fileName)));
			this.#checkSerial(serial, () => lightmapBake.destroy());
		}
		const previousBake = this.#lightmapBake;
		this.#lightmapBake = lightmapBake;
		this.#renderer.getLightSet().getLightEnvironment().setLightmaps(lightmapBake !== null ? lightmapBake.getLightmaps() : []);
		this.#applyLightProbes();
		if (previousBake !== null) {
			previousBake.destroy();
		}
		for (const record of this.#recordList) {
			if (record.sourceKey !== "") {
				await this.#syncObjects([record], serial);
			}
		}
	}

	//==============================================================================
	// 라이트 프로브 읽기.
	//==============================================================================
	async #loadLightProbes(serial) {
		const probeFile = this.#data.lightProbes;
		const lightProbes = isGiven(probeFile) ? LightProbeGroup.createFromJsonText(new System.TextDecoder().decode(await this.#readBytes(probeFile))) : null;
		this.#checkSerial(serial, () => lightProbes !== null && lightProbes.destroy());
		const previousProbes = this.#lightProbes;
		this.#lightProbes = lightProbes;
		this.#applyLightProbes();
		if (previousProbes !== null) {
			previousProbes.destroy();
		}
	}

	//==============================================================================
	// 받을 라이트 프로브 걸기. (따로 적은 것이 구운 폴더의 것보다 먼저)
	//==============================================================================
	#applyLightProbes() {
		const bakedProbes = this.#lightmapBake !== null ? this.#lightmapBake.getLightProbes() : null;
		this.#renderer.getLightSet().getLightEnvironment().setLightProbes(this.#lightProbes !== null ? this.#lightProbes : bakedProbes);
	}

	//==============================================================================
	// 반사 프로브의 큐브 한 변 읽기. (environment.reflectionProbeResolution, 적지 않았으면 0)
	//==============================================================================
	#readReflectionProbeResolution() {
		const resolution = this.#readSection(SceneSection3D.environment).reflectionProbeResolution;
		return isGiven(resolution) ? resolution : 0;
	}

	//==============================================================================
	// 지은 반사 프로브의 큐브 한 변이 문서와 다른지. (면의 파일로 채운 프로브는 크기를 바꾸면 다시 채워야 해 무리를 다시 짓는다)
	//==============================================================================
	#isReflectionProbeResolutionChanged() {
		return this.#reflectionProbes !== null && this.#reflectionProbeResolution !== this.#readReflectionProbeResolution();
	}

	//==============================================================================
	// 반사 프로브 짓기. (여섯 면의 파일을 적었으면 그것으로 채우고, 아니면 그릴 때 장면을 찍는다)
	//==============================================================================
	async #loadReflectionProbes(serial) {
		const probeList = [];
		for (const settings of this.#readList("reflectionProbes")) {
			const faceFiles = settings.faceFiles;
			let faceList = null;
			if (isGiven(faceFiles)) {
				faceList = [];
				for (const file of faceFiles) {
					faceList.push(await readFacePixels(this.#webGL2RenderingContext, await this.#readBytes(file)));
				}
			}
			probeList.push({ settings: settings, faceList: faceList });
		}
		this.#checkSerial(serial);
		const previousProbes = this.#reflectionProbes;
		this.#reflectionProbes = null;
		this.#attachedProbeList = [];
		if (probeList.length > 0) {
			this.#reflectionProbeResolution = this.#readReflectionProbeResolution();
			this.#reflectionProbes = new ReflectionProbeGroup(this.#webGL2RenderingContext, { resolution: this.#reflectionProbeResolution });
			for (const { settings, faceList } of probeList) {
				const probe = this.#reflectionProbes.addProbe(this.#createProbeOptions(settings));
				if (isGiven(settings.parent)) {
					this.#attachedProbeList.push({ settings: settings, probe: probe });
				}
				if (faceList !== null) {
					this.#reflectionProbes.setProbeFaces(probe, faceList.map((face) => face.data), faceList[0].size);
				}
			}
		}
		this.#renderer.getLightSet().getLightEnvironment().setReflectionProbes(this.#reflectionProbes);
		if (previousProbes !== null) {
			previousProbes.destroy();
		}
	}

	//==============================================================================
	// 텍스처의 열쇠. (같은 파일을 같은 꼴로 올린 것은 나눠 쓴다)
	//==============================================================================
	#readTextureKey(file, options) {
		return `${joinScenePath("", file)}|${System.JSON.stringify([this.#readFileRevision(file), options.isColorData !== false, options.isMipmapped !== false, options.isRepeated !== false, options.isFiltered !== false, isGiven(options.anisotropy) ? options.anisotropy : 0])}`;
	}

	//==============================================================================
	// 텍스처 꺼내기. (없으면 읽어 올린다, 다 쓰면 releaseTexture)
	//==============================================================================
	async #acquireTexture(file, options, serial) {
		const key = this.#readTextureKey(file, options);
		let textureEntry = this.#textureTable.get(key);
		if (textureEntry === undefined) {
			const bytes = await this.#readBytes(file);
			this.#checkSerial(serial);
			const renderer = this.#renderer;
			let texture = null;
			try {
				texture = await renderer.createTextureAsync(convertTextureImage(bytes), { ...options, uploadBytesPerFrame: 0 });
			}
			catch (error) {
				this.#checkSerial(serial);
				throw new SceneError3D("textureUnreadable", `Scene3D: 텍스처 ${file} 을(를) 풀지 못했다. (${error.message})`, { pathList: [file], cause: error });
			}
			this.#checkSerial(serial, () => this.#webGL2RenderingContext.deleteTexture(texture));
			textureEntry = { key: key, texture: texture, count: 0 };
			this.#textureTable.set(key, textureEntry);
		}
		textureEntry.count += 1;
		return textureEntry;
	}

	//==============================================================================
	// 텍스처 놓기. (아무도 쓰지 않으면 지운다)
	//==============================================================================
	#releaseTexture(textureEntry) {
		textureEntry.count -= 1;
		if (textureEntry.count <= 0) {
			this.#renderer.deleteTexture(textureEntry.texture);
			this.#textureTable.delete(textureEntry.key);
		}
	}

	//==============================================================================
	// 재질의 칸 꺼내기. (문서의 값이 바뀌었으면 텍스처를 읽어 새로 짓는다)
	//==============================================================================
	async #readMaterialEntry(name, serial) {
		const settings = this.#findMaterial(name);
		const previousEntry = this.#materialTable.get(name);
		if (previousEntry !== undefined && previousEntry.settings === settings) {
			return previousEntry;
		}
		const textures = new System.Map();
		const textureEntryList = [];
		try {
			for (const { name: valueName, file, options } of readMaterialTextureEntries(settings)) {
				const textureEntry = await this.#acquireTexture(file, options, serial);
				textureEntryList.push(textureEntry);
				textures.set(valueName, textureEntry.texture);
			}
		}
		catch (error) {
			if (error !== STALE_TASK) {
				textureEntryList.forEach((textureEntry) => this.#releaseTexture(textureEntry));
			}
			throw error;
		}
		this.#deleteMaterialEntry(settings.name); // 텍스처를 읽는 사이 이름을 바꿨으면 새 이름이다.
		const materialEntry = { settings: settings, textures: textures, textureEntryList: textureEntryList, shared: null, variantTable: new System.Map() };
		this.#materialTable.set(settings.name, materialEntry);
		return materialEntry;
	}

	//==============================================================================
	// 재질의 칸 지우기. (텍스처는 줄에 선 일이 모두 끝나 앞의 재질로 그리는 물체가 없을 때 놓는다)
	//==============================================================================
	#deleteMaterialEntry(name) {
		const materialEntry = this.#materialTable.get(name);
		if (materialEntry === undefined) {
			return;
		}
		this.#materialTable.delete(name);
		this.#retiredTextureEntryList.push(...materialEntry.textureEntryList);
		if (this.#pendingTaskCount === 0) {
			this.#releaseRetiredTextures();
		}
	}

	//==============================================================================
	// 갈아 끼운 재질이 쥐던 텍스처 놓기.
	//==============================================================================
	#releaseRetiredTextures() {
		this.#retiredTextureEntryList.splice(0).forEach((textureEntry) => this.#releaseTexture(textureEntry));
	}

	//==============================================================================
	// 재질의 그리기 꼴 꺼내기. (모형의 재질을 이어받는 것은 모형의 재질마다, 아니면 하나를 나눠 쓴다)
	//==============================================================================
	async #readMaterialOptions(name, modelEntry, drawable, serial) {
		const materialEntry = await this.#readMaterialEntry(name, serial);
		const settings = materialEntry.settings;
		if (settings.isMaterialFollowed !== true || modelEntry === null) {
			if (materialEntry.shared === null) {
				materialEntry.shared = createMaterialOptions(settings, materialEntry.textures, null, this.#colorSpace, this.#toonMaterialTable);
			}
			return materialEntry.shared;
		}
		const materialIndex = drawable.meshDescription.materialIndex;
		const key = `${modelEntry.key}|${materialIndex}`;
		let options = materialEntry.variantTable.get(key);
		if (options === undefined) {
			const gltfMaterial = materialIndex >= 0 ? modelEntry.json.materials[materialIndex] : {};
			const type = readMaterialType(settings);
			// Lit 과 피부는 모형이 이미 올린 텍스처를 빌려 쓰고, 툰과 Unlit 은 제 색 공간의 꼴로 따로 올린다.
			const textures = type === "toon" || type === "unlit" ? await this.#readModelTextures(modelEntry, gltfMaterial, type, serial) : {};
			options = createMaterialOptions(settings, materialEntry.textures, { litMaterial: drawable.material, gltfMaterial: gltfMaterial, textures: textures }, this.#colorSpace, this.#toonMaterialTable);
			materialEntry.variantTable.set(key, options);
		}
		return options;
	}

	//==============================================================================
	// 모형 파일의 그림을 툰과 Unlit 의 텍스처로 올리기. (그림마다 한 번)
	//==============================================================================
	async #readModelTextures(modelEntry, gltfMaterial, type, serial) {
		const pbrMetallicRoughness = isGiven(gltfMaterial.pbrMetallicRoughness) ? gltfMaterial.pbrMetallicRoughness : EMPTY_RECORD;
		const slotList = [["baseColorTexture", pbrMetallicRoughness.baseColorTexture, true]];
		if (type === "toon") {
			slotList.push(["normalTexture", gltfMaterial.normalTexture, false], ["emissiveTexture", gltfMaterial.emissiveTexture, true]);
		}
		const textures = {};
		for (const [name, textureInfo, isColorData] of slotList) {
			if (!isGiven(textureInfo)) {
				continue;
			}
			const texture = await this.#readModelTexture(modelEntry, modelEntry.json.textures[textureInfo.index].source, isColorData, serial);
			if (texture !== null) {
				textures[name] = texture;
			}
		}
		return textures;
	}

	//==============================================================================
	// 모형 파일의 그림 하나를 텍스처로. (바깥 파일을 가리키는 그림이면 null)
	//==============================================================================
	async #readModelTexture(modelEntry, imageIndex, isColorData, serial) {
		const key = `${imageIndex}|${isColorData}`;
		const readyTexture = modelEntry.imageTextureTable.get(key);
		if (readyTexture !== undefined) {
			return readyTexture;
		}
		if (modelEntry.imageBytesList !== null) {
			// FBX 의 그림은 아래 줄이 V 0 이라, 모형이 제 재질의 그림을 올리는 길로 뒤집어 올린다.
			const flippedTexture = await modelEntry.source.getSharedMaterial(0).createTexture({ bytes: modelEntry.imageBytesList[imageIndex], mimeType: null, flipY: true, isColorData: isColorData && this.#colorSpace === ColorSpace.linear }, [255, 255, 255, 255]);
			this.#checkSerial(serial, () => this.#webGL2RenderingContext.deleteTexture(flippedTexture));
			modelEntry.imageTextureTable.set(key, flippedTexture);
			return flippedTexture;
		}
		const image = modelEntry.json.images[imageIndex];
		if (image === undefined || image.bufferView === undefined) {
			return null;
		}
		if (modelEntry.bytes === null) {
			modelEntry.bytes = await this.#readBytes(modelEntry.file);
			this.#checkSerial(serial);
		}
		const { binaryBuffer } = SkinnedModel.readGlbChunks(readArrayBuffer(modelEntry.bytes));
		const bufferView = modelEntry.json.bufferViews[image.bufferView];
		const decodedImage = await decodeGlbImage({ mimeType: image.mimeType, data: new System.Uint8Array(binaryBuffer, isGiven(bufferView.byteOffset) ? bufferView.byteOffset : 0, bufferView.byteLength) });
		this.#checkSerial(serial);
		const texture = this.#renderer.createTexture(decodedImage, { isColorData: isColorData });
		modelEntry.imageTextureTable.set(key, texture);
		return texture;
	}

	//==============================================================================
	// FBX 의 중간 표현 읽기. (바깥 텍스처까지, 찾지 못한 것은 알릴 글로)
	//==============================================================================
	async #readFbxContent(arrayBuffer, file, serial) {
		const { sceneData, missingTextureList, warningList } = await readSceneFbx(arrayBuffer, file);
		const imageBytesList = await System.Promise.all(missingTextureList.map(async (missingTexture) => {
			for (const path of missingTexture.pathList) {
				try {
					return await this.#readBytes(path);
				}
				catch {
					// 다음 자리에서 찾는다.
				}
			}
			return null;
		}));
		this.#checkSerial(serial);
		missingTextureList.forEach((missingTexture, index) => {
			const warning = writeSceneFbxTexture(sceneData, missingTexture, imageBytesList[index]);
			if (warning !== null) {
				warningList.push(warning);
			}
		});
		warningList.forEach((warning) => System.console.warn(`Scene3D: 모형 ${file}: ${warning.text}`));
		return { sceneData: sceneData, warningList: warningList, ...createFbxMaterialJson(sceneData) };
	}

	//==============================================================================
	// 모형 꺼내기. (같은 파일은 한 번만 올려 나눠 쓴다, 다 쓰면 releaseModel)
	//==============================================================================
	async #acquireModel(key, file, isMtoonFollowed, serial) {
		let modelEntry = this.#modelTable.get(key);
		if (modelEntry === undefined) {
			const bytes = await this.#readBytes(file);
			const arrayBuffer = readArrayBuffer(bytes);
			let fbxContent = null;
			let json = null;
			let source = null;
			let isMtoonUsed = false;
			let mtoonSet = null;
			try {
				if (readSceneModelFormat(bytes) === "fbx") {
					fbxContent = await this.#readFbxContent(arrayBuffer, file, serial);
				}
				json = fbxContent !== null ? fbxContent.json : SkinnedModel.readGlbChunks(arrayBuffer).json;
				this.#checkSerial(serial);
				if (fbxContent !== null) {
					source = SkinnedModel.createWithoutShaderProgram(this.#webGL2RenderingContext);
					await source.parseFbxContent(fbxContent.sceneData);
				}
				else {
					isMtoonUsed = isMtoonFollowed && readMtoonMaterials(json).some((material) => readMtoonDescription(json, material) !== null);
					source = await SkinnedModel.loadFromBytes(this.#webGL2RenderingContext, arrayBuffer, null, this.#colorSpace, isMtoonUsed ? { isMtoonFollowed: true } : null);
				}
			}
			catch (error) {
				if (error === STALE_TASK) {
					throw error;
				}
				this.#checkSerial(serial);
				throw new SceneError3D("modelUnreadable", `Scene3D: 모형 ${file} 을(를) 읽지 못했다. (${error.message})`, { pathList: [file], cause: error });
			}
			this.#checkSerial(serial, () => source.destroy());
			if (isMtoonUsed) {
				try {
					mtoonSet = await MtoonMaterialSet.loadForSkinnedModel(this.#renderer, arrayBuffer);
				}
				catch (error) {
					source.destroy();
					this.#checkSerial(serial);
					throw new SceneError3D("modelToonUnreadable", `Scene3D: 모형 ${file} 의 툰 재질을 읽지 못했다. (${error.message})`, { pathList: [file], cause: error });
				}
				this.#checkSerial(serial, () => {
					mtoonSet.destroy();
					source.destroy();
				});
			}
			source.applyPose([]);
			modelEntry = { key: key, file: file, source: source, json: json, bytes: bytes, imageBytesList: fbxContent !== null ? fbxContent.imageBytesList : null, warningList: fbxContent !== null ? fbxContent.warningList : [], count: 0, restBounds: readSkinnedBounds(source), restModel: null, motionBoundsTable: new System.Map(), imageTextureTable: new System.Map(), mtoonSet: mtoonSet };
			this.#modelTable.set(key, modelEntry);
		}
		modelEntry.count += 1;
		return modelEntry;
	}

	//==============================================================================
	// 모형 놓기. (아무도 쓰지 않으면 지운다)
	//==============================================================================
	#releaseModel(modelEntry) {
		modelEntry.count -= 1;
		if (modelEntry.count <= 0) {
			this.#deleteModelEntry(modelEntry);
		}
	}

	//==============================================================================
	// 모형 지우기. (이어받은 재질과 따로 올린 텍스처까지)
	//==============================================================================
	#deleteModelEntry(modelEntry) {
		if (this.#modelTable.get(modelEntry.key) !== modelEntry) {
			return;
		}
		this.#modelTable.delete(modelEntry.key);
		for (const materialEntry of this.#materialTable.values()) {
			for (const key of System.Array.from(materialEntry.variantTable.keys())) {
				if (key.startsWith(`${modelEntry.key}|`)) {
					materialEntry.variantTable.delete(key);
				}
			}
		}
		for (const texture of modelEntry.imageTextureTable.values()) {
			this.#renderer.deleteTexture(texture);
		}
		if (modelEntry.restModel !== null) {
			modelEntry.restModel.getDrawableList().forEach((drawable) => this.#renderer.deleteMeshBatches(drawable.mesh));
			modelEntry.restModel.destroy();
		}
		if (modelEntry.mtoonSet !== null) {
			modelEntry.mtoonSet.destroy();
		}
		modelEntry.source.destroy();
	}

	//==============================================================================
	// 모형 파일의 툰 재질을 시간과 장면의 빛에 맞추기.
	//==============================================================================
	#updateMtoonSets(deltaTime) {
		for (const modelEntry of this.#modelTable.values()) {
			if (modelEntry.mtoonSet !== null) {
				modelEntry.mtoonSet.update(deltaTime);
			}
		}
	}

	//==============================================================================
	// 화면 비율 바깥선의 굵기를 물체의 거리에 맞추기. (같은 모형을 여러 거리에 놓을 수 있어 물체의 꼴마다 적는다)
	//==============================================================================
	#refreshMtoonOutline(record) {
		const mtoonSet = record.modelEntry.mtoonSet;
		if (mtoonSet === null || record.worldBounds === null) {
			return;
		}
		const camera = this.#camera;
		const elements = record.modelMatrix.getElements();
		const scale = System.Math.sqrt(elements[4] * elements[4] + elements[5] * elements[5] + elements[6] * elements[6]);
		if (camera.isOrthographic()) {
			mtoonSet.updateScreenOutline(camera.getOrthographicHeight() * 0.5 / scale, System.Math.PI / 2);
		}
		else {
			const center = readBoundsCenter(record.worldBounds);
			const eyePosition = camera.getEyePosition();
			const [x, y, z] = [center[0] - eyePosition.x, center[1] - eyePosition.y, center[2] - eyePosition.z];
			mtoonSet.updateScreenOutline(System.Math.sqrt(x * x + y * y + z * z) / scale, camera.getFieldOfView());
		}
		const drawOptionsList = mtoonSet.getDrawOptionsList();
		for (const { drawable, options } of record.drawableOptionsList) {
			const drawOptions = drawOptionsList[drawable];
			if (options.material === drawOptions.material && drawOptions.outlineWidthScale !== undefined) {
				options.outlineWidthScale = drawOptions.outlineWidthScale;
			}
		}
	}

	//==============================================================================
	// 지형 자료의 열쇠. (파일의 번호와 경로)
	//==============================================================================
	#readTerrainDataKey(file) {
		const path = joinScenePath("", file);
		return `${this.#readFileRevision(path)}:${path}`;
	}

	//==============================================================================
	// 뿌리기 자료의 열쇠. (지형과 같은 표에 담아 갈래를 앞에 붙인다)
	//==============================================================================
	#readFoliageDataKey(file) {
		return `foliage|${this.#readTerrainDataKey(file)}`;
	}

	//==============================================================================
	// 뿌리기가 쓰는 모형의 열쇠. (같은 파일을 놓은 물체와 하나를 나눠 쓴다)
	//==============================================================================
	#readFoliageModelKey(file) {
		return `model:${this.#readTerrainDataKey(file)}`;
	}

	//==============================================================================
	// 지형이나 뿌리기의 자료 꺼내기. (같은 파일은 하나를 나눠 쓴다, 다 쓰면 releaseFieldData)
	//==============================================================================
	async #acquireFieldData(key, file, serial) {
		let dataEntry = this.#fieldDataTable.get(key);
		if (dataEntry === undefined) {
			const bytes = await this.#readBytes(file);
			this.#checkSerial(serial);
			const isFoliage = key.startsWith("foliage|");
			const data = isFoliage ? FoliageData.createFromBytes(bytes) : TerrainData.createFromBytes(bytes);
			if (data === null) {
				const kindText = isFoliage ? "뿌리기" : "지형";
				throw new SceneError3D(isFoliage ? "foliageUnreadable" : "terrainUnreadable", `Scene3D: ${kindText} ${file} 을(를) 읽지 못했다. (${kindText} 자료의 꼴이 아니거나 깨졌다)`, { pathList: [file] });
			}
			dataEntry = { key: key, file: file, data: data, count: 0, isEdited: false, heightRevision: 0 };
			this.#fieldDataTable.set(key, dataEntry);
		}
		dataEntry.count += 1;
		return dataEntry;
	}

	//==============================================================================
	// 지형이나 뿌리기의 자료 놓기. (아무도 쓰지 않으면 지운다, 붓으로 고친 것은 파일에 없는 것이라 파일이 바뀔 때까지 남긴다)
	//==============================================================================
	#releaseFieldData(dataEntry) {
		dataEntry.count -= 1;
		const key = dataEntry.key.startsWith("foliage|") ? this.#readFoliageDataKey(dataEntry.file) : this.#readTerrainDataKey(dataEntry.file);
		if (dataEntry.count <= 0 && (!dataEntry.isEdited || dataEntry.key !== key)) {
			this.#fieldDataTable.delete(dataEntry.key);
		}
	}

	//==============================================================================
	// 지형을 문서에 맞출 계획 짓기. (새로 쓰는 그림을 모두 읽는다, 아직 걸지 않는다)
	//==============================================================================
	async #loadTerrainPlan(terrain, settings, serial) {
		const plan = terrain.createPlan(settings, (file) => this.#readTerrainDataKey(file));
		const imageTable = new System.Map();
		for (const imageEntry of plan.imageList) {
			for (let slot = 0; slot < imageEntry.fileList.length; ++slot) {
				const file = imageEntry.fileList[slot];
				if (file === null) {
					continue;
				}
				if (!imageTable.has(file)) {
					const bytes = await this.#readBytes(file);
					try {
						imageTable.set(file, await decodeImageBytes(bytes));
					}
					catch (error) {
						throw new SceneError3D("textureUnreadable", `Scene3D: 텍스처 ${file} 을(를) 풀지 못했다. (${error.message})`, { pathList: [file], cause: error });
					}
					this.#checkSerial(serial);
				}
				imageEntry.images[slot] = imageTable.get(file);
			}
		}
		return plan;
	}

	//==============================================================================
	// 뿌리기를 문서에 맞출 계획 짓기. (종류마다 단계의 모형과 재질을 모두 읽는다, 아직 걸지 않는다)
	//==============================================================================
	async #loadFoliagePlan(settings, serial) {
		const plan = [];
		try {
			for (const type of readFoliageTypes(settings)) {
				const levelPlanList = [];
				plan.push(levelPlanList);
				for (const level of readFoliageLevels(type)) {
					if (!isGiven(level.model)) {
						const options = isGiven(level.material) ? await this.#readMaterialOptions(level.material, null, null, serial) : this.#readDefaultMeshOptions();
						levelPlanList.push({ key: `mesh:${System.JSON.stringify(level.mesh)}`, modelEntry: null, model: null, optionsList: [options] });
						continue;
					}
					const key = this.#readFoliageModelKey(level.model);
					const levelPlan = { key: key, modelEntry: await this.#acquireModel(key, joinScenePath("", level.model), false, serial), model: null, optionsList: [] };
					levelPlanList.push(levelPlan);
					levelPlan.model = this.#readRestModel(levelPlan.modelEntry);
					for (const drawable of levelPlan.modelEntry.source.getDrawableList()) {
						levelPlan.optionsList.push(isGiven(level.material) ? await this.#readMaterialOptions(level.material, levelPlan.modelEntry, drawable, serial) : EMPTY_RECORD);
					}
				}
			}
		}
		catch (error) {
			if (error !== STALE_TASK) {
				this.#releaseFoliagePlan(plan);
			}
			throw error;
		}
		return plan;
	}

	//==============================================================================
	// 걸지 않은 뿌리기 계획의 모형 놓기.
	//==============================================================================
	#releaseFoliagePlan(plan) {
		plan.flat().filter((levelPlan) => levelPlan.modelEntry !== null).forEach((levelPlan) => this.#releaseModel(levelPlan.modelEntry));
	}

	//==============================================================================
	// 재질을 문서에 맞추기. (쓰는 물체의 그리기 꼴을 다시 짓는다)
	//==============================================================================
	async #syncMaterial(name, serial) {
		const userList = this.#recordList.filter((record) => readObjectMaterialNames(record.data).includes(name));
		if (userList.length === 0) {
			this.#deleteMaterialEntry(name);
			return;
		}
		await this.#syncObjects(userList, serial);
	}

	//==============================================================================
	// 물체가 읽을 모형 파일의 경로. (구운 폴더가 두 번째 UV 를 넣어 새로 쓴 모형이면 그 파일)
	//==============================================================================
	#readModelPath(data) {
		const bakedFile = this.#lightmapBake !== null ? this.#lightmapBake.readMeshFileName(data.model) : null;
		return bakedFile !== null ? joinScenePath(readSceneDirectory(this.#data.lightmap), bakedFile) : joinScenePath("", data.model);
	}

	//==============================================================================
	// 물체의 원본 열쇠. (모형 파일과 그 번호, 기본 도형의 값, 비었으면 빈 글)
	//==============================================================================
	#readSourceKey(record) {
		const data = record.data;
		if (isGiven(data.model)) {
			const file = this.#readModelPath(data);
			return `model:${this.#readFileRevision(file)}:${file}${data.isMtoonFollowed === true ? "|mtoon" : ""}`;
		}
		if (isGiven(data.terrain)) {
			return `terrain:${this.#readTerrainDataKey(data.terrain.file)}`;
		}
		if (isGiven(data.foliage)) {
			return `foliage:${this.#readFoliageDataKey(data.foliage.file)}`;
		}
		if (isGiven(data.mesh)) {
			// 저만의 도형을 쓰는 것. (구운 두 번째 UV 는 구울 때의 이름마다 다르고, 그리는 차례를 지키는 것은 나눠 쓰지 않는다)
			const lightmapKey = this.#lightmapBake !== null ? `${this.#data.lightmap}:${readLightmapName(data)}` : "";
			return `mesh:${this.#isOrderFixed(data) ? record.serial : ""}:${lightmapKey}:${System.JSON.stringify(data.mesh)}`;
		}
		return "";
	}

	//==============================================================================
	// 물체들을 문서에 맞추기. (모형과 도형과 그리기 꼴을 모두 지은 뒤에 한꺼번에 건다, 하나라도 읽지 못하면 모두 앞의 모습 그대로)
	//==============================================================================
	async #syncObjects(recordList, serial) {
		const loadedList = [];
		const isFetchStarted = this.#fetchedFileTable.size === 0; // 씬을 지을 때는 이미 읽기 시작한 것이 있다.
		if (recordList.length > 1) {
			this.#startFetching(recordList, []);
		}
		try {
			for (const record of recordList) {
				if (!record.isRemoved) {
					loadedList.push(await this.#loadObject(record, serial));
				}
			}
			this.#checkSerial(serial);
			this.#checkPartNames(loadedList);
		}
		catch (error) {
			if (error !== STALE_TASK) {
				loadedList.forEach((loaded) => this.#releaseLoaded(loaded));
			}
			throw error;
		}
		finally {
			if (isFetchStarted) {
				this.#fetchedFileTable.clear();
			}
		}
		this.#applyLoadedObjects(loadedList);
		const expandedList = loadedList.filter(({ record, expansion }) => expansion !== null && !record.isRemoved);
		for (const { record, expansion } of expandedList) {
			const previousCount = record.partList.length;
			this.#replaceParts(record, expansion);
			if (expandedList.length === 1) {
				// 하나면 그 자리만 간다. (씬을 지을 때는 물체마다 온다)
				const partIndex = this.#recordList.indexOf(record) + 1;
				this.#recordList = [...this.#recordList.slice(0, partIndex), ...record.partList, ...this.#recordList.slice(partIndex + previousCount)];
			}
		}
		if (expandedList.length > 1) {
			this.#placeParts();
		}
		this.#isLayoutDirty = true;
		this.#isProbeDirty = true;
	}

	//==============================================================================
	// 지은 것을 물체에 걸기. (그 사이 뺀 물체의 것은 놓는다)
	//==============================================================================
	#applyLoadedObjects(loadedList) {
		for (const loaded of loadedList) {
			const { record, source, drawing, terrainPlan, foliagePlan } = loaded;
			if (record.isRemoved) {
				this.#releaseLoaded(loaded);
				continue;
			}
			if (source !== null) {
				const previousSource = { modelEntry: record.modelEntry, model: record.model, meshEntry: record.meshEntry, terrain: record.terrain, foliage: record.foliage };
				System.Object.assign(record, source, { appliedClipName: null });
				this.#loadingSourceSet.delete(source);
				this.#releaseSource(previousSource);
				this.#refreshClip(record);
			}
			System.Object.assign(record, drawing);
			if (terrainPlan !== null) {
				record.terrain.apply(terrainPlan.settings, terrainPlan.plan, drawing.options);
				record.restBounds = record.terrain.getTerrain().getBounds();
			}
			if (foliagePlan !== null) {
				const previousEntryList = record.foliage.getModelEntryList();
				record.foliage.apply(foliagePlan.settings, foliagePlan.plan, drawing.options);
				previousEntryList.forEach((modelEntry) => this.#releaseModel(modelEntry));
				record.restBounds = record.foliage.readBounds();
			}
			record.isPoseDirty = true;
			record.isLayoutDirty = true;
		}
	}

	//==============================================================================
	// 걸지 않은 것 놓기. (프리팹 안의 것까지)
	//==============================================================================
	#releaseLoaded(loaded) {
		if (loaded.source !== null) {
			this.#releaseSource(loaded.source);
		}
		if (loaded.foliagePlan !== null) {
			this.#releaseFoliagePlan(loaded.foliagePlan.plan);
		}
		if (loaded.expansion !== null) {
			loaded.expansion.loadedList.forEach((loadedPart) => this.#releaseLoaded(loadedPart));
		}
	}

	//==============================================================================
	// 새로 펼친 프리팹의 안쪽 이름이 겹치는지 살피기. (걸기 바로 앞에, 읽는 사이 더한 물체까지)
	//==============================================================================
	#checkPartNames(loadedList) {
		const nameSet = new System.Set();
		for (const { record, expansion } of loadedList) {
			if (expansion === null || record.isRemoved) {
				continue;
			}
			for (const { record: part } of expansion.loadedList) {
				this.#namePart(record, part); // 읽는 사이 놓은 물체의 이름을 바꿨으면 새 이름이다.
				const name = part.data.name;
				const otherRecord = this.#findRecord(name);
				if (nameSet.has(name) || (otherRecord !== null && otherRecord.root !== record)) {
					throw new SceneError3D("nameRepeated", `Scene3D: 프리팹 ${record.data.prefab} 안의 물체의 이름 "${name}" 이(가) 겹친다.`, { nameList: [name], pathList: [record.data.prefab] });
				}
				nameSet.add(name);
			}
		}
	}

	//==============================================================================
	// 놓은 물체의 안쪽 물체 갈아 끼우기.
	//==============================================================================
	#replaceParts(record, expansion) {
		for (const part of record.partList) {
			part.isRemoved = true;
			this.#recordTable.delete(part.data.name);
			this.#releaseRecordSource(part);
		}
		record.partList = expansion.loadedList.map((loadedPart) => loadedPart.record);
		record.prefabKey = expansion.key;
		record.prefabFileList = expansion.fileList;
		record.partList.forEach((part) => this.#recordTable.set(part.data.name, part));
		this.#applyLoadedObjects(expansion.loadedList);
	}

	//==============================================================================
	// 안쪽 물체를 놓은 물체 바로 뒤에 두기. (문서의 차례가 바뀌었거나 새로 펼친 뒤에)
	//==============================================================================
	#placeParts() {
		this.#recordList = this.#recordList.filter((record) => record.root === null).flatMap((record) => [record, ...record.partList]);
	}

	//==============================================================================
	// 안쪽 물체의 이름과 부모, 구울 때의 이름 쓰기. (놓은 물체의 이름에서)
	//==============================================================================
	#namePart(root, part) {
		const data = part.data;
		data.name = `${root.data.name}/${part.partName}`;
		data.parent = part.partParentName !== "" ? `${root.data.name}/${part.partParentName}` : root.data.name;
		data.lightmapName = readPartLightmapName(root.data, part.partName);
		if (part.partSurfaceName !== "") {
			data.foliage.surface = `${root.data.name}/${part.partSurfaceName}`;
		}
	}

	//==============================================================================
	// 프리팹 펼치기. (안의 물체를 짓고 모형과 재질까지 읽는다, 아직 걸지 않는다)
	//==============================================================================
	async #expandPrefab(record, prefabKey, serial) {
		const loadedList = [];
		const fileList = [];
		if (prefabKey !== "") {
			const partList = await this.#createParts(record, record, "", [], fileList, serial);
			this.#startFetching(partList, []);
			try {
				for (const part of partList) {
					loadedList.push(await this.#loadObject(part, serial));
					if (this.#streamingSliceTime !== 0 && System.performance.now() - this.#streamingSliceTime >= this.#streamingBudget) {
						await waitForFrame();
						this.#checkSerial(serial);
						this.#streamingSliceTime = System.performance.now();
					}
				}
			}
			catch (error) {
				if (error !== STALE_TASK) {
					loadedList.forEach((loaded) => this.#releaseLoaded(loaded));
				}
				throw error;
			}
		}
		return { key: prefabKey, fileList: fileList, loadedList: loadedList };
	}

	//==============================================================================
	// 프리팹 파일 하나의 물체들 짓기. (안의 프리팹까지 그리는 차례로)
	//==============================================================================
	/**
	 * @param { object } root - 문서에 적힌 놓은 물체의 상태.
	 * @param { object } owner - 이 파일을 가리키는 물체의 상태. (root 이거나 그 안쪽 물체)
	 * @param { string } ownerName - owner 의 놓은 물체에서 본 이름. (root 면 빈 글)
	 * @param { Array<string> } chainList - 여기까지 거친 프리팹 파일. (고리를 막는다)
	 * @param { Array<string> } fileList - 읽은 프리팹 파일을 모을 목록.
	 * @param { number } serial - 자원의 번호.
	 * @returns { Promise<Array<object>> } 물체의 상태.
	 * @private
	 */
	async #createParts(root, owner, ownerName, chainList, fileList, serial) {
		const file = joinScenePath("", owner.data.prefab);
		const nextChainList = [...chainList, file];
		if (chainList.includes(file)) {
			throw new SceneError3D("prefabCycle", `Scene3D: 프리팹이 자신을 품고 있다. (${nextChainList.join(" → ")})`, { pathList: nextChainList });
		}
		const prefab = await this.#acquirePrefab(file, serial);
		if (!fileList.includes(file)) {
			fileList.push(file);
		}
		const readPartName = (name) => ownerName !== "" ? `${ownerName}/${name}` : name;
		const partList = [];
		for (const object of prefab.objects) {
			const part = this.#createRecord(cloneSceneValue(object));
			part.root = root;
			part.partName = readPartName(object.name);
			part.partParentName = isGiven(object.parent) ? readPartName(object.parent) : ownerName;
			part.partSurfaceName = isGiven(object.foliage) && isGiven(object.foliage.surface) ? readPartName(object.foliage.surface) : "";
			this.#namePart(root, part);
			if (isGiven(object.prefab)) {
				part.partList = await this.#createParts(root, part, part.partName, nextChainList, fileList, serial);
			}
			partList.push(part, ...part.partList);
		}
		return partList;
	}

	//==============================================================================
	// 프리팹 파일 얻기. (파일마다 한 번만 읽는다)
	//==============================================================================
	async #acquirePrefab(file, serial) {
		const readyPrefab = this.#prefabTable.get(file);
		if (readyPrefab !== undefined) {
			return readyPrefab;
		}
		const bytes = await this.#readBytes(file);
		this.#checkSerial(serial);
		let data = null;
		try {
			data = parseSceneText(new System.TextDecoder().decode(bytes));
		}
		catch (error) {
			throw new SceneError3D("prefabUnreadable", `Scene3D: 프리팹 ${file} 을(를) 읽지 못했다. (${error.message})`, { pathList: [file], cause: error });
		}
		const colorSpace = isGiven(data.colorSpace) ? data.colorSpace : ColorSpace.gamma;
		if (colorSpace !== this.#colorSpace) {
			System.console.warn(`Scene3D: 프리팹 ${file} 의 색 공간(${colorSpace})이 씬의 색 공간(${this.#colorSpace})과 다릅니다. 씬의 색 공간으로 그립니다.`);
		}
		const prefab = readScenePrefab(data, file);
		this.#addPrefab(prefab);
		return prefab;
	}

	//==============================================================================
	// 프리팹을 표에 넣기.
	//==============================================================================
	#addPrefab(prefab) {
		this.#prefabTable.set(prefab.file, prefab);
		prefab.materials.forEach((material) => this.#prefabMaterialTable.set(material.name, material));
	}

	//==============================================================================
	// 읽은 프리팹 잊기. (쓰는 물체는 다음에 맞출 때 파일을 다시 읽어 펼친다)
	//==============================================================================
	#forgetPrefab(file) {
		const prefab = this.#prefabTable.get(file);
		if (prefab !== undefined) {
			this.#prefabTable.delete(file);
			prefab.materials.forEach((material) => this.#prefabMaterialTable.delete(material.name));
		}
		this.#recordList.filter((record) => record.prefabFileList.includes(file)).forEach((record) => {
			record.prefabKey = "";
		});
	}

	//==============================================================================
	// 물체 하나의 모형이나 도형과 그리기 꼴 짓기. (아직 걸지 않는다, 원본이 그대로면 source 는 null, 펼친 프리팹이 그대로면 expansion 은 null)
	//==============================================================================
	async #loadObject(record, serial) {
		this.#checkSerial(serial);
		const data = record.data;
		const sourceKey = this.#readSourceKey(record);
		let nextSource = null;
		if (sourceKey !== record.sourceKey) {
			nextSource = { sourceKey: sourceKey, modelEntry: null, model: null, meshEntry: null, mesh: null, terrain: null, foliage: null, restBounds: null, isModelTaken: false };
			if (sourceKey.startsWith("model:")) {
				nextSource.modelEntry = await this.#acquireModel(sourceKey, this.#readModelPath(data), data.isMtoonFollowed === true, serial);
				this.#checkSerial(serial);
				nextSource.model = nextSource.modelEntry.source.createInstance();
				nextSource.restBounds = nextSource.modelEntry.restBounds;
			}
			else if (sourceKey.startsWith("terrain:")) {
				nextSource.terrain = new SceneTerrain(this.#renderer, await this.#acquireFieldData(this.#readTerrainDataKey(data.terrain.file), data.terrain.file, serial));
			}
			else if (sourceKey.startsWith("foliage:")) {
				nextSource.foliage = new SceneFoliage(this.#renderer, await this.#acquireFieldData(this.#readFoliageDataKey(data.foliage.file), data.foliage.file, serial));
			}
			else if (sourceKey !== "") {
				nextSource.meshEntry = this.#acquireMesh(sourceKey, data);
				nextSource.mesh = nextSource.meshEntry.mesh;
				nextSource.restBounds = nextSource.meshEntry.restBounds;
			}
			this.#loadingSourceSet.add(nextSource);
		}
		try {
			// 안쪽의 프리팹은 놓은 물체가 한꺼번에 펼친다.
			const prefabKey = record.root === null && isGiven(data.prefab) && !this.#isStreamedOut(record) ? `${joinScenePath("", data.prefab)}|${isGiven(data.lightmapName) ? data.lightmapName : ""}|${isGiven(data.lightmapNames) ? System.JSON.stringify(data.lightmapNames) : ""}` : "";
			// 프리팹을 잊은 뒤라 열쇠가 비었어도 안쪽이 남아 있으면 비운다.
			const isPartLeft = record.root === null && prefabKey === "" && record.partList.length > 0;
			const expansion = prefabKey !== record.prefabKey || isPartLeft ? await this.#expandPrefab(record, prefabKey, serial) : null;
			const source = nextSource !== null ? nextSource : record;
			const terrainPlan = source.terrain !== null ? { settings: data.terrain, plan: await this.#loadTerrainPlan(source.terrain, data.terrain, serial) } : null;
			const drawing = await this.#createDrawing(data, source, serial);
			const foliagePlan = source.foliage !== null ? { settings: data.foliage, plan: await this.#loadFoliagePlan(data.foliage, serial) } : null;
			return { record: record, source: nextSource, drawing: drawing, expansion: expansion, terrainPlan: terrainPlan, foliagePlan: foliagePlan };
		}
		catch (error) {
			if (nextSource !== null && error !== STALE_TASK) {
				this.#releaseSource(nextSource);
			}
			throw error;
		}
	}

	//==============================================================================
	// 기본 도형 얻기. (같은 값으로 올린 것이 있으면 나눠 쓴다, 라이트맵을 구운 물체처럼 따로여야 하는 것은 열쇠가 다르다)
	//==============================================================================
	#acquireMesh(key, data) {
		let meshEntry = this.#meshTable.get(key);
		if (meshEntry !== undefined) {
			meshEntry.count += 1;
			return meshEntry;
		}
		const geometry = createSceneGeometry(data.mesh);
		const builder = new MeshBuilder();
		const outlineWidth = isGiven(data.mesh.outlineWidth) ? data.mesh.outlineWidth : 0;
		builder.addPart(geometry, Matrix4.createIdentity(), "#ffffff", outlineWidth > 0 ? { outlineWidth: outlineWidth } : { hasOutline: false });
		const arrays = builder.readArrays();
		meshEntry = { key: key, mesh: this.#renderer.createMesh(this.#lightmapBake !== null ? this.#lightmapBake.readMeshArrays(readLightmapName(data), arrays) : arrays), restBounds: readPositionBounds(geometry.positions), count: 1 };
		this.#meshTable.set(key, meshEntry);
		return meshEntry;
	}

	//==============================================================================
	// 그리는 차례가 화면을 바꾸는 물체인지. (그 재질이나 drawOptions 가 스텐실이나 깊이 쓰기를 바꾼 것, 메시를 나눠 쓰지 않아 전과 같은 차례로 그린다)
	//==============================================================================
	#isOrderFixed(data) {
		if (isDrawOrderFixed(data.drawOptions)) {
			return true;
		}
		const materialNameList = readObjectMaterialNames(data);
		return materialNameList.some((name) => {
			const material = this.#findMaterial(name);
			return material !== null && isDrawOrderFixed(material);
		});
	}

	//==============================================================================
	// 물체의 모형 내주기. (게임이 자세를 바꿀 수 있어 그 뒤로는 제 인스턴스로 그린다, SceneObject3D 가 부른다)
	//==============================================================================
	/**
	 * @param { object } record - 물체의 상태.
	 * @returns { SkinnedModel | null } 모형. (없으면 null)
	 * @private
	 */
	takeObjectModel(record) {
		if (record.model !== null && !record.isModelTaken) {
			record.isModelTaken = true;
			this.#refreshPose(record);
		}
		return record.model;
	}

	//==============================================================================
	// 그릴 모형 인스턴스. (클립도 모프 가중치도 없는 물체는 모형마다 하나인 기본 자세의 것을 같이 쓴다, 그래서 한 번에 묶여 그려진다)
	//==============================================================================
	#readDrawnModel(record) {
		if (this.#isPosed(record) || record.isOrderFixed) {
			this.#refreshPose(record);
			return record.model;
		}
		return this.#readRestModel(record.modelEntry);
	}

	//==============================================================================
	// 기본 자세가 아닐 수 있는 모형인지. (클립, 모프 가중치, 게임이 꺼내 간 것)
	//==============================================================================
	#isPosed(record) {
		return record.clipName !== null || isGiven(record.data.morphWeights) || record.isModelTaken;
	}

	//==============================================================================
	// 기본 자세로 서 있는 인스턴스. (모형마다 하나)
	//==============================================================================
	#readRestModel(modelEntry) {
		if (modelEntry.restModel === null) {
			modelEntry.restModel = modelEntry.source.createInstance();
			modelEntry.restModel.applyPose([]);
		}
		return modelEntry.restModel;
	}

	//==============================================================================
	// 물체의 그리기 꼴 짓기. (재질의 값, 라이트맵의 자리, 물체의 drawOptions 차례로 뒤가 이긴다)
	//==============================================================================
	async #createDrawing(data, source, serial) {
		const objectOptions = readDrawOptions(isGiven(data.drawOptions) ? data.drawOptions : EMPTY_RECORD, COMMON_DRAW_OPTION_TABLE, EMPTY_TEXTURE_TABLE);
		const lightmapOptions = this.#lightmapBake !== null ? this.#lightmapBake.readDrawOptions(readLightmapName(data)) : {};
		const drawing = { options: EMPTY_RECORD, drawableOptionsList: [], hiddenDrawableSet: null, isShadowCaster: objectOptions.castsShadow !== false, isOrderFixed: this.#isOrderFixed(data) };
		const readCastsShadow = (options) => {
			const material = options.material;
			return options.castsShadow !== false && (material === undefined || material.getCastsShadow());
		};
		if (source.mesh !== null) {
			const materialOptions = isGiven(data.material) ? await this.#readMaterialOptions(data.material, null, null, serial) : this.#readDefaultMeshOptions();
			drawing.options = { ...materialOptions, ...lightmapOptions, ...objectOptions };
			drawing.isShadowCaster = readCastsShadow(drawing.options);
			return drawing;
		}
		if (source.model === null) {
			drawing.options = source.terrain !== null || source.foliage !== null ? objectOptions : EMPTY_RECORD;
			return drawing;
		}
		const nodeList = source.model.getNodeList();
		const drawableList = source.model.getDrawableList();
		const overrideList = (isGiven(data.drawableMaterials) ? data.drawableMaterials : []).map((entry) => ({ drawable: entry.drawable, options: entry }));
		const hiddenDrawableSet = new System.Set();
		const mtoonOptionsList = source.modelEntry.mtoonSet !== null ? source.modelEntry.mtoonSet.getDrawOptionsList() : null;
		let isShadowCaster = false;
		for (let drawableIndex = 0; drawableIndex < drawableList.length; ++drawableIndex) {
			const drawable = drawableList[drawableIndex];
			const override = findDrawableOptions(overrideList, nodeList, drawable, drawableIndex);
			if (override !== null && override.isVisible === false) {
				hiddenDrawableSet.add(drawableIndex);
				continue;
			}
			const materialName = override !== null && isGiven(override.material) ? override.material : data.material;
			const materialOptions = isGiven(materialName) ? await this.#readMaterialOptions(materialName, source.modelEntry, source.modelEntry.source.getDrawableList()[drawableIndex], serial) : mtoonOptionsList !== null ? mtoonOptionsList[drawableIndex] : {};
			const options = { ...materialOptions, ...lightmapOptions, ...objectOptions };
			drawing.drawableOptionsList.push({ drawable: drawableIndex, options: options });
			isShadowCaster = isShadowCaster || readCastsShadow(options);
		}
		drawing.hiddenDrawableSet = hiddenDrawableSet.size > 0 ? hiddenDrawableSet : null;
		drawing.isShadowCaster = isShadowCaster;
		return drawing;
	}

	//==============================================================================
	// 재질을 적지 않은 기본 도형의 꼴. (흰 Lit 하나를 나눠 쓴다)
	//==============================================================================
	#readDefaultMeshOptions() {
		let options = this.#meshMaterialTable.get("");
		if (options === undefined) {
			options = createMaterialOptions({ name: "sceneDefault", type: "lit" }, EMPTY_TEXTURE_TABLE, null, this.#colorSpace, this.#toonMaterialTable);
			this.#meshMaterialTable.set("", options);
		}
		return options;
	}

	//==============================================================================
	// 모형과 도형 놓기.
	//==============================================================================
	#releaseSource(source) {
		this.#loadingSourceSet.delete(source);
		if (source.model !== null) {
			source.model.destroy();
		}
		if (source.modelEntry !== null) {
			this.#releaseModel(source.modelEntry);
		}
		if (source.terrain !== null) {
			source.terrain.destroy();
			this.#releaseFieldData(source.terrain.getDataEntry());
		}
		if (source.foliage !== null) {
			const modelEntryList = source.foliage.getModelEntryList();
			source.foliage.destroy();
			modelEntryList.forEach((modelEntry) => this.#releaseModel(modelEntry));
			this.#releaseFieldData(source.foliage.getDataEntry());
		}
		const meshEntry = source.meshEntry;
		if (meshEntry !== null) {
			meshEntry.count -= 1;
			if (meshEntry.count <= 0) {
				this.#meshTable.delete(meshEntry.key);
				this.#renderer.deleteMesh(meshEntry.mesh);
			}
		}
	}

	//==============================================================================
	// 물체가 쥔 모형과 도형 놓기. (빈 물체가 된다)
	//==============================================================================
	#releaseRecordSource(record) {
		const source = { modelEntry: record.modelEntry, model: record.model, meshEntry: record.meshEntry, terrain: record.terrain, foliage: record.foliage };
		System.Object.assign(record, { sourceKey: "", modelEntry: null, model: null, meshEntry: null, mesh: null, terrain: null, foliage: null, restBounds: null, isModelTaken: false, options: EMPTY_RECORD, drawableOptionsList: [], hiddenDrawableSet: null, clipName: null, appliedClipName: null });
		record.isLayoutDirty = true;
		this.#releaseSource(source);
	}

	//==============================================================================
	// 물체의 자세 셈하기. (클립의 시각이 바뀌었거나 모형이 바뀐 것만, 시각만으로 정해져 저장했다 다시 읽어도 같은 자세다)
	//==============================================================================
	#refreshPose(record) {
		if (!record.isPoseDirty || record.model === null) {
			return;
		}
		record.isPoseDirty = false;
		if (record.appliedClipName !== null && record.appliedClipName !== record.clipName) {
			// 앞 클립이 바꾼 모프 가중치가 남지 않게 새 인스턴스로 갈아 끼운다. (GPU 자원은 다시 올리지 않는다)
			record.model.destroy();
			record.model = record.modelEntry.source.createInstance();
			record.appliedClipName = null;
		}
		const model = record.model;
		if (record.clipName !== null) {
			if (record.appliedClipName !== record.clipName) {
				model.playAnimation(record.clipName, 0);
				record.appliedClipName = record.clipName;
			}
			model.setAnimationLoop(record.data.animation.isLoop !== false);
			model.setAnimationTime(record.time);
			model.update(0);
		}
		else {
			model.applyPose([]);
		}
		const morphWeights = record.data.morphWeights;
		if (isGiven(morphWeights)) {
			for (const targetName of System.Object.keys(morphWeights)) {
				model.setMorphWeight(targetName, morphWeights[targetName]);
			}
		}
	}

	//==============================================================================
	// 지금 카메라의 값. (고르지 않았으면 첫 카메라, 없으면 null)
	//==============================================================================
	#readActiveCamera() {
		const cameras = this.#readList("cameras");
		const activeCamera = cameras.find((camera) => camera.name === this.#data.activeCamera);
		if (activeCamera !== undefined) {
			return activeCamera;
		}
		return cameras.length > 0 ? cameras[0] : null;
	}

	//==============================================================================
	// 카메라에 값 걸기. (fit 이 있으면 물체의 상자에 맞춘다, isStreaming 이면 나눠 읽기의 거리를 잴 상자에)
	//==============================================================================
	#applyCamera(settings, aspectRatio, isStreaming = false) {
		const camera = this.#camera;
		const defaults = new Camera3D();
		const readValue = (name, defaultValue) => isGiven(settings[name]) ? settings[name] : defaultValue;
		let eyePosition = readValue("eyePosition", defaults.getEyePosition().toArray());
		let targetPosition = readValue("targetPosition", defaults.getTargetPosition().toArray());
		let upDirection = readValue("upDirection", defaults.getUpDirection().toArray());
		const parentMatrix = this.#readAttachedMatrix(settings);
		if (parentMatrix !== null) {
			eyePosition = transformPosition(parentMatrix, eyePosition);
			targetPosition = transformPosition(parentMatrix, targetPosition);
			upDirection = transformDirection(parentMatrix, upDirection);
		}
		const isOrthographic = settings.isOrthographic === true;
		const fieldOfView = readValue("fieldOfView", defaults.getFieldOfView());
		let orthographicHeight = readValue("orthographicHeight", defaults.getOrthographicHeight());
		let fitBounds = null;
		if (isGiven(settings.fit)) {
			this.refreshLayout();
			const record = isGiven(settings.fit.object) ? this.#findRecord(settings.fit.object) : null;
			fitBounds = isGiven(settings.fit.object) ? (record !== null ? record.worldMotionBounds : null) : this.#sceneBounds; // 클립이 도는 동안 뻗는 자리까지 든다.
			if (isStreaming && (record !== null || !isGiven(settings.fit.object))) {
				fitBounds = this.#readStreamingFitBounds(record);
			}
			if (fitBounds !== null) {
				const margin = isGiven(settings.fit.margin) ? settings.fit.margin : DEFAULT_FIT_MARGIN;
				const view = readFitView(fitBounds, { eyePosition: eyePosition, targetPosition: targetPosition, upDirection: upDirection, isOrthographic: isOrthographic, fieldOfView: fieldOfView, aspectRatio: aspectRatio, margin: margin });
				eyePosition = view.eyePosition;
				targetPosition = view.targetPosition;
				orthographicHeight = isOrthographic ? view.orthographicHeight : orthographicHeight;
			}
		}
		const nearDistance = readValue("nearDistance", defaults.getNearDistance());
		const farDistance = readValue("farDistance", defaults.getFarDistance());
		camera.setAspectRatio(aspectRatio);
		if (isOrthographic) {
			camera.setOrthographic(orthographicHeight, nearDistance, farDistance);
		}
		else {
			camera.setPerspective(fieldOfView, nearDistance, farDistance);
		}
		camera.lookAt(eyePosition, targetPosition, upDirection);
		if (fitBounds !== null && !isGiven(settings.nearDistance) && !isGiven(settings.farDistance)) {
			const clipBounds = this.#sceneBounds !== null ? this.#sceneBounds : fitBounds;
			camera.fitClipDistances(readBoundsCenter(clipBounds), readBoundsRadius(clipBounds) * 1.01);
		}
	}

	//==============================================================================
	// 다른 카메라를 씬의 카메라와 같게 맞추기. (노드 뷰의 카메라, 3D 점 위의 2D 표시)
	//==============================================================================
	#copyCameraTo(target) {
		const camera = this.#camera;
		if (camera.isOrthographic()) {
			target.setOrthographic(camera.getOrthographicHeight(), camera.getNearDistance(), camera.getFarDistance());
		}
		else {
			target.setPerspective(camera.getFieldOfView(), camera.getNearDistance(), camera.getFarDistance());
		}
		target.lookAt(camera.getEyePosition(), camera.getTargetPosition(), camera.getUpDirection());
	}

	//==============================================================================
	// 후처리 지우기. (색 표 텍스처까지, 다음 그리기에서 문서대로 다시 짓는다)
	//==============================================================================
	#deletePostProcess() {
		const postProcess = this.#postProcess;
		if (postProcess === null) {
			return;
		}
		postProcess.deleteColorLookupTexture(this.#colorLookupTexture);
		this.#colorLookupTexture = null;
		this.#queue.setPostProcess(null);
		postProcess.destroy();
		this.#postProcess = null;
		this.#appliedPostProcess = null;
	}

	//==============================================================================
	// 후처리를 문서에 맞추기. (생성 때만 정하는 칸이 바뀌거나 적었던 칸을 지웠으면 다시 짓는다)
	//==============================================================================
	#refreshPostProcess(width, height) {
		const settings = this.#readEnabledSection(SceneSection3D.postProcess);
		if (settings === null) {
			this.#deletePostProcess();
			return;
		}
		const appliedSettings = this.#appliedPostProcess;
		if (appliedSettings !== null && appliedSettings !== settings && (hasRemovedSetting(appliedSettings, settings) || ["useFloatColor", "depthBits", "useStencil"].some((name) => appliedSettings[name] !== settings[name]) || isGiven(appliedSettings.litArea) !== isGiven(settings.litArea))) {
			this.#deletePostProcess();
		}
		if (this.#postProcess === null) {
			this.#postProcess = createPostProcess(this.#webGL2RenderingContext, width, height, settings, this.#colorSpace);
			this.#queue.setPostProcess(this.#postProcess);
		}
		const postProcess = this.#postProcess;
		if (this.#appliedPostProcess !== settings) {
			const colorLookupFile = this.#readColorLookupKey() !== "" ? this.#colorLookupFile : null;
			if (colorLookupFile !== null && this.#colorLookupTexture === null) {
				this.#colorLookupTexture = postProcess.createColorLookupTexture(colorLookupFile.lookup);
			}
			applyPostProcessSettings(postProcess, settings, colorLookupFile !== null ? { texture: this.#colorLookupTexture, domain: colorLookupFile.lookup } : null);
			this.#appliedPostProcess = settings;
		}
		postProcess.resize(width, height);
	}

	//==============================================================================
	// 화면 바깥선을 문서에 맞추기.
	//==============================================================================
	#refreshScreenOutline() {
		const settings = this.#readEnabledSection(SceneSection3D.screenOutline);
		if (settings === null || (this.#appliedScreenOutline !== settings && hasRemovedSetting(this.#appliedScreenOutline, settings))) {
			if (this.#screenOutline !== null) {
				this.#queue.setScreenOutline(null);
				this.#screenOutline.destroy();
				this.#screenOutline = null;
				this.#appliedScreenOutline = null;
			}
			if (settings === null) {
				return;
			}
		}
		if (this.#screenOutline === null) {
			this.#screenOutline = createScreenOutline(this.#webGL2RenderingContext, this.#colorSpace);
			this.#queue.setScreenOutline(this.#screenOutline);
		}
		if (this.#appliedScreenOutline !== settings) {
			applyScreenOutlineSettings(this.#screenOutline, settings);
			this.#appliedScreenOutline = settings;
		}
	}

	//==============================================================================
	// 해 그림자 판을 문서에 맞추고 빛 행렬 정하기. (extent 를 적지 않으면 드리우는 물체에 맞춘다)
	//==============================================================================
	#refreshShadowMap() {
		const renderer = this.#renderer;
		const settings = this.#readEnabledSection(SceneSection3D.shadow);
		if (settings === null || (this.#appliedShadow !== settings && hasRemovedSetting(this.#appliedShadow, settings))) {
			if (this.#shadowMap !== null) {
				renderer.setShadow(null);
				this.#shadowMap.destroy();
				this.#shadowMap = null;
				this.#appliedShadow = null;
			}
			if (settings === null) {
				return;
			}
		}
		if (this.#shadowMap === null) {
			this.#shadowMap = new ShadowMap(this.#webGL2RenderingContext, isGiven(settings.resolution) ? settings.resolution : undefined);
		}
		const shadowMap = this.#shadowMap;
		if (this.#appliedShadow !== settings) {
			this.#applyShadowSettings(shadowMap, settings);
			this.#appliedShadow = settings;
		}
		const sunDirection = renderer.getSunDirection();
		if (isGiven(settings.extent)) {
			const nearDistance = isGiven(settings.nearDistance) ? settings.nearDistance : settings.extent * 0.1;
			shadowMap.updateLightMatrix(isGiven(settings.focusPosition) ? settings.focusPosition : [0, 0, 0], sunDirection, settings.extent, nearDistance, isGiven(settings.farDistance) ? settings.farDistance : settings.extent * 4);
		}
		else if (this.#casterBounds !== null) {
			const fit = readFitShadow(this.#casterBounds, this.#sceneBounds, isGiven(settings.margin) ? settings.margin : DEFAULT_SHADOW_MARGIN);
			shadowMap.updateLightMatrix(fit.focusPosition, sunDirection, fit.extent, fit.nearDistance, fit.farDistance);
		}
		if (shadowMap.isCharacterShadowEnabled()) {
			const boundsList = this.#recordList.filter((record) => record.isShown && record.worldMotionBounds !== null && this.#isCharacterCaster(record)).map((record) => ({ center: readBoundsCenter(record.worldMotionBounds), radius: readBoundsRadius(record.worldMotionBounds) }));
			shadowMap.fitCharacterLightMatrix(boundsList, sunDirection);
		}
	}

	//==============================================================================
	// 캐릭터 그림자 칸에 드리우는 물체인지.
	//==============================================================================
	#isCharacterCaster(record) {
		return record.options.castsCharacterShadow === true || record.drawableOptionsList.some((entry) => entry.options.castsCharacterShadow === true);
	}

	//==============================================================================
	// 해 그림자 판의 값 걸기.
	//==============================================================================
	#applyShadowSettings(shadowMap, settings) {
		const renderer = this.#renderer;
		if (isGiven(settings.resolution) && shadowMap.getResolution() !== settings.resolution) {
			shadowMap.setResolution(settings.resolution);
		}
		if (isGiven(settings.characterResolution)) {
			shadowMap.setCharacterShadowEnabled(settings.characterResolution > 0);
			shadowMap.setCharacterResolution(settings.characterResolution);
		}
		if (isGiven(settings.depthBias) || isGiven(settings.normalBias)) {
			shadowMap.setBias(isGiven(settings.depthBias) ? settings.depthBias : shadowMap.getDepthBias(), isGiven(settings.normalBias) ? settings.normalBias : shadowMap.getNormalBias());
		}
		if (isGiven(settings.lightAngularRadius)) {
			shadowMap.setLightAngularRadius(settings.lightAngularRadius);
		}
		if (isGiven(settings.focusStep)) {
			shadowMap.setFocusStep(settings.focusStep);
		}
		if (isGiven(settings.updateMode)) {
			shadowMap.setUpdateMode(settings.updateMode, isGiven(settings.updateInterval) ? settings.updateInterval : 1);
		}
		renderer.setShadowFilter(isGiven(settings.filter) ? settings.filter : ShadowFilter.pcf3x3);
		renderer.setQualityFollowing(QualityItem.shadowFilter, !isGiven(settings.filter));
		renderer.setShadow(shadowMap, isGiven(settings.strength) ? settings.strength : DEFAULT_SHADOW_STRENGTH);
	}

	//==============================================================================
	// 점광과 스포트라이트 그림자 아틀라스를 문서에 맞추기. (그림자를 드리우는 점광이 있을 때만)
	//==============================================================================
	#refreshShadowAtlas() {
		const renderer = this.#renderer;
		const shadowSettings = this.#data.shadow;
		const pointLights = renderer.getLightSet().getLightEnvironment().getPointLights();
		const isUsed = pointLights.some((pointLight) => pointLight.castsShadow) && !(isGiven(shadowSettings) && shadowSettings.isEnabled === false);
		const settings = isGiven(shadowSettings) && isGiven(shadowSettings.atlas) ? shadowSettings.atlas : EMPTY_RECORD;
		if (this.#shadowAtlas !== null && (!isUsed || !isSameSceneValue(this.#appliedShadowAtlas, settings))) {
			renderer.setLocalShadows(null);
			this.#shadowAtlas.destroy();
			this.#shadowAtlas = null;
		}
		if (!isUsed) {
			return;
		}
		if (this.#shadowAtlas === null) {
			this.#shadowAtlas = new ShadowAtlas(this.#webGL2RenderingContext, isGiven(settings.resolution) ? settings.resolution : undefined, isGiven(settings.tileResolution) ? settings.tileResolution : undefined);
			this.#appliedShadowAtlas = settings;
			renderer.setLocalShadows(this.#shadowAtlas, isGiven(settings.strength) ? settings.strength : 1);
		}
		this.#shadowAtlas.updateLights(pointLights);
	}

	//==============================================================================
	// 물체를 그리기 줄에 담기. (문서의 차례대로)
	//==============================================================================
	#fillQueue(viewportHeight) {
		const queue = this.#queue;
		queue.clear();
		for (const record of this.#recordList) {
			if (!record.isShown) {
				continue;
			}
			if (record.mesh !== null) {
				queue.addMesh(record.mesh, record.modelMatrix, record.options);
			}
			else if (record.terrain !== null) {
				record.terrain.getTerrain().addToDrawQueue(queue, this.#camera, viewportHeight);
			}
			else if (record.foliage !== null) {
				const foliage = record.foliage.getFoliage();
				foliage.setTime(this.#elapsedTime);
				foliage.update(record.foliage.getDataEntry().data, this.#camera);
				foliage.addToDrawQueue(queue);
			}
			else if (record.model !== null) {
				const model = this.#readDrawnModel(record);
				this.#refreshMtoonOutline(record);
				if (record.hiddenDrawableSet === null) {
					queue.addSkinnedModel(model, record.modelMatrix, EMPTY_RECORD, record.drawableOptionsList);
				}
				else {
					this.#addVisibleDrawables(record, model);
				}
			}
		}
	}

	//==============================================================================
	// 숨기지 않은 드로어블만 담기. (addSkinnedModel 과 같은 꼴과 차례, 숨긴 것은 그림자와 선에도 들지 않게 담지 않는다)
	//==============================================================================
	#addVisibleDrawables(record, model) {
		const queue = this.#queue;
		const drawableList = model.getDrawableList();
		const skinList = model.getSkinList();
		const sharedLineId = queue.getItemCount() % SCREEN_OUTLINE_MAXIMUM_LINE_ID + 1;
		for (const { drawable: drawableIndex, options } of record.drawableOptionsList) {
			const drawable = drawableList[drawableIndex];
			const drawOptions = { material: drawable.material, lineId: sharedLineId, ...options, jointMatrices: skinList[drawable.skinIndex].jointMatrixArray };
			queue.addMesh(drawable.mesh, record.modelMatrix, drawOptions);
			const blendedMaterial = drawOptions.material.readBlendedPassMaterial();
			if (blendedMaterial !== null) {
				queue.addMesh(drawable.mesh, record.modelMatrix, { ...drawOptions, material: blendedMaterial, castsShadow: false, castsCharacterShadow: false });
			}
		}
	}

	//==============================================================================
	// 한 프레임 그리기. (isOverlay 면 엔진의 2D 위라, 비치는 바탕은 화면을 비우지 않고 얹는다)
	//==============================================================================
	#drawTo(outputFramebuffer, outputViewport, isOverlay) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const renderer = this.#renderer;
		if (renderer === null || this.#isContextLost || webGL2RenderingContext.isContextLost()) {
			return;
		}
		const width = System.Math.max(1, outputViewport[2]);
		const height = System.Math.max(1, outputViewport[3]);
		const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		const previousViewport = webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT);
		this.refreshLayout();
		this.#refreshPostProcess(width, height);
		this.#refreshScreenOutline();
		const cameraSettings = this.#readActiveCamera();
		this.#applyCamera(cameraSettings !== null ? cameraSettings : EMPTY_RECORD, width / height);
		this.#refreshShadowMap();
		this.#refreshShadowAtlas();
		this.#updateMtoonSets(0); // 고친 빛을 따라간다.
		this.#fillQueue(height);
		const queue = this.#queue;
		const camera = this.#camera;
		renderer.clearScreenRect();
		renderer.setFrameTime(this.#elapsedTime);
		try {
			if (this.#shadowMap !== null) {
				queue.drawShadows(renderer, this.#shadowMap);
			}
			if (this.#shadowAtlas !== null) {
				queue.drawLocalShadows(renderer, this.#shadowAtlas);
			}
			if (this.#reflectionProbes !== null) {
				this.#updateReflectionProbes();
			}
			const environment = this.#readSection(SceneSection3D.environment);
			const backgroundColor = isGiven(environment.backgroundColor) ? environment.backgroundColor : [0, 0, 0];
			const backgroundAlpha = isGiven(environment.backgroundAlpha) ? environment.backgroundAlpha : 1;
			if (this.#postProcess !== null) {
				this.#drawWithPostProcess(outputFramebuffer, outputViewport, backgroundColor, backgroundAlpha);
			}
			else {
				this.#drawDirect(outputFramebuffer, outputViewport, backgroundColor, backgroundAlpha, isOverlay);
			}
		}
		finally {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
			webGL2RenderingContext.viewport(previousViewport[0], previousViewport[1], previousViewport[2], previousViewport[3]);
		}
	}

	//==============================================================================
	// 반사 프로브 찍기. (저절로 찍는 것은 씬을 고친 뒤 다시 찍는다, 클립이 움직인 것만으로는 다시 찍지 않는다)
	//==============================================================================
	#updateReflectionProbes() {
		const reflectionProbes = this.#reflectionProbes;
		if (this.#isProbeDirty) {
			this.#isProbeDirty = false;
			for (const probe of reflectionProbes.getProbes()) {
				if (probe.getOptions().refresh !== ReflectionProbeRefresh.manual) {
					probe.requestCapture();
				}
			}
		}
		reflectionProbes.update(this.#renderer, (renderer, view) => this.#queue.drawProbeView(renderer, view));
	}

	//==============================================================================
	// 후처리를 거쳐 그리기.
	//==============================================================================
	#drawWithPostProcess(outputFramebuffer, outputViewport, backgroundColor, backgroundAlpha) {
		const renderer = this.#renderer;
		const postProcess = this.#postProcess;
		const camera = this.#camera;
		const isHdr = postProcess.getUseFloatColor();
		renderer.setHdrOutput(isHdr);
		if (this.#screenOutline !== null) {
			this.#screenOutline.setHdrOutput(isHdr);
		}
		postProcess.setAlphaOutput(backgroundAlpha < 1, backgroundAlpha);
		const litArea = this.#readSection(SceneSection3D.postProcess).litArea;
		if (isGiven(litArea)) {
			postProcess.setLitArea(isGiven(litArea.center) ? litArea.center : [0, 0, 0], isGiven(litArea.innerRadius) ? litArea.innerRadius : 0, isGiven(litArea.outerRadius) ? litArea.outerRadius : 1, camera.getInverseViewProjectionMatrix());
		}
		postProcess.begin(isHdr ? backgroundColor : encodeDisplayColor(backgroundColor, this.#colorSpace));
		this.#queue.draw(renderer, camera);
		postProcess.end(outputFramebuffer, outputViewport);
	}

	//==============================================================================
	// 화면에 바로 그리기. (후처리를 적지 않은 씬, 바탕을 비우고 LDR 로)
	//==============================================================================
	#drawDirect(outputFramebuffer, outputViewport, backgroundColor, backgroundAlpha, isOverlay) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const renderer = this.#renderer;
		renderer.setHdrOutput(false);
		if (this.#screenOutline !== null) {
			this.#screenOutline.setHdrOutput(false);
		}
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, outputFramebuffer);
		webGL2RenderingContext.viewport(outputViewport[0], outputViewport[1], outputViewport[2], outputViewport[3]);
		const isColorCleared = !isOverlay || backgroundAlpha >= 1;
		const clearMask = (isColorCleared ? webGL2RenderingContext.COLOR_BUFFER_BIT : 0) | (isOverlay ? 0 : webGL2RenderingContext.DEPTH_BUFFER_BIT | webGL2RenderingContext.STENCIL_BUFFER_BIT);
		if (clearMask !== 0) {
			const isScissorTestEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.SCISSOR_TEST);
			const scissorBox = webGL2RenderingContext.getParameter(webGL2RenderingContext.SCISSOR_BOX);
			// 바깥에서 건 가위(2D 자르기)가 있으면 겹친 자리만 비운다.
			const left = isScissorTestEnabled ? System.Math.max(scissorBox[0], outputViewport[0]) : outputViewport[0];
			const bottom = isScissorTestEnabled ? System.Math.max(scissorBox[1], outputViewport[1]) : outputViewport[1];
			const right = isScissorTestEnabled ? System.Math.min(scissorBox[0] + scissorBox[2], outputViewport[0] + outputViewport[2]) : outputViewport[0] + outputViewport[2];
			const top = isScissorTestEnabled ? System.Math.min(scissorBox[1] + scissorBox[3], outputViewport[1] + outputViewport[3]) : outputViewport[1] + outputViewport[3];
			const color = encodeDisplayColor(backgroundColor, this.#colorSpace);
			webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
			webGL2RenderingContext.scissor(left, bottom, System.Math.max(0, right - left), System.Math.max(0, top - bottom));
			webGL2RenderingContext.colorMask(true, true, true, true);
			webGL2RenderingContext.depthMask(true);
			webGL2RenderingContext.clearColor(color[0] * backgroundAlpha, color[1] * backgroundAlpha, color[2] * backgroundAlpha, backgroundAlpha);
			webGL2RenderingContext.clear(clearMask);
			webGL2RenderingContext.scissor(scissorBox[0], scissorBox[1], scissorBox[2], scissorBox[3]);
			if (!isScissorTestEnabled) {
				webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
			}
		}
		this.#queue.draw(renderer, this.#camera);
	}
}
