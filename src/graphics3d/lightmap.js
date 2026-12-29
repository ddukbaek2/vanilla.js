//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { decodeStraightImage, runWithFileColors } from "../core/graphic/browsergraphiclimit.js";
import { CompressedTexture, CompressedTextureFormat } from "../core/graphic/compressedtexture.js";
import { QualityItem, readEngineQualitySettings } from "../core/qualitysettings.js";
import { LightProbeGroup } from "./lightprobegroup.js";
import { VERTEX_FLOAT_COUNT } from "./toon/meshbuilder.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 굽는 도구가 낸 결과(JSON)의 꼴 이름과 판.
const LIGHTMAP_BAKE_KIND = "lightmapBake";
const LIGHTMAP_BAKE_VERSION = 1;

// 텍스처를 지을 때 쓰는 유닛. (Renderer3D.createTexture 와 같다)
const TEXTURE_UPLOAD_UNIT = 4;

// 그림을 풀 때의 옵션. (알파가 자료라 미리 곱하지 않고, 색 프로필도 걸지 않는다)
const BITMAP_OPTIONS = { premultiplyAlpha: "none", colorSpaceConversion: "none" };


//==============================================================================
// 텍스처 하나 짓기. (올리기는 콜백이 한다, 밉맵이 없고 쌍선형이고 가장자리에서 멈춘다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
 * @param { Function } upload - 묶인 TEXTURE_2D 에 올리는 함수.
 * @returns { WebGLTexture } 텍스처.
 */
function createLightmapTexture(webGL2RenderingContext, upload) {
	const texture = webGL2RenderingContext.createTexture();
	const isPremultiplied = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
	const isFlipped = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL);
	webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
	webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, false);
	webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + TEXTURE_UPLOAD_UNIT);
	webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
	try {
		upload();
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
	}
	catch (error) {
		webGL2RenderingContext.deleteTexture(texture);
		throw error;
	}
	finally {
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, isPremultiplied);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, isFlipped);
	}
	return texture;
}


//==============================================================================
// 라이트맵. (정적 물체가 두 번째 UV 로 읽는 구운 빛 한 장, 유니티 LightmapData, 언리얼 Lightmass 라이트맵, three.js lightMap 자리)
// - 색은 선형이고 확산 바탕빛이다. 흰 면이 내보내는 빛의 밝기라 바탕색만 곱하면 된다. (고른 하늘 아래 트인 면은 하늘 값과 같다)
// - 꼴은 둘이다. 반 정밀도 실수(KTX2 의 RGBA16F, 텍셀마다 8 바이트)와 RGBM(PNG, 색 = rgb x 알파 x 범위, 텍셀마다 4 바이트)이다.
// - 방향 라이트맵은 텍셀마다 빛이 오는 쪽의 평균 벡터다. 방향이 주된 쪽이고 길이가 그쪽에 몰린 몫이다. 노멀 맵을 건 면이 구운 빛에서도 살아난다. (유니티 Directional Mode, 없으면 색만 읽는다)
// - LightEnvironment.setLightmaps 에 걸고, 그리기 꼴의 lightmapIndex 와 lightmapScaleOffset 으로 자리를 준다. 첫 줄이 V 0 이다.
// - 밉맵은 없다. (밉 단계는 아틀라스의 조각 사이 빈 자리를 섞어 이음매로 새어 든다)
//==============================================================================
/**
 * @example <caption>코드로 지은 라이트맵을 바닥에 입히기</caption>
 * import { ToonRenderer, Lightmap, LitMaterial, MeshBuilder, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const builder = new MeshBuilder();
 * const corners = new Float32Array([-1, 0, 1, 1, 0, 1, 1, 0, -1, -1, 0, -1]);
 * const uvs = [0, 0, 1, 0, 1, 1, 0, 1];
 * builder.addTriangles(corners, new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), [0, 1, 2, 0, 2, 3], Matrix4.createIdentity(), [1, 1, 1], 0, false, null, null, uvs, uvs);
 * const mesh = renderer.createMesh(builder.readArrays());
 * const lightmap = Lightmap.createFromPixels(webGL2RenderingContext, 2, 1, new Float32Array([1, 0.2, 0.1, 1, 0.1, 0.2, 1, 1]));
 * renderer.getLightSet().getLightEnvironment().setLightmaps([lightmap]);
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 2, 2), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.9, 2, 0.1, 50));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { material: new LitMaterial(), lightmapIndex: 0, lightmapScaleOffset: [1, 1, 0, 0] });
 * renderer.endFrame();
 * lightmap.destroy();
 */
export class Lightmap extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { WebGLTexture } */ #colorTexture;
	/** @private @type { WebGLTexture | null } */ #directionTexture;
	/** @private @type { number } */ #width;
	/** @private @type { number } */ #height;
	/** @private @type { number } */ #rgbmRange; // RGBM 이면 그 범위, 실수면 0.

	//==============================================================================
	// 생성. (createFromPixels, createFromBytes 가 짓는다, 게임이 지은 텍스처로도 짓는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { WebGLTexture } colorTexture - 색 텍스처. (destroy 가 지운다)
	 * @param { WebGLTexture | null } directionTexture - 방향 텍스처. (없으면 null)
	 * @param { number } width - 너비.
	 * @param { number } height - 높이.
	 * @param { number } [rgbmRange] - 색 텍스처가 RGBM 이면 그 범위. (기본 0 은 실수 텍스처)
	 */
	constructor(webGL2RenderingContext, colorTexture, directionTexture, width, height, rgbmRange = 0) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#colorTexture = colorTexture;
		this.#directionTexture = directionTexture;
		this.#width = width;
		this.#height = height;
		this.#rgbmRange = rgbmRange;
	}

	//==============================================================================
	// 화소로 짓기. (코드로 지은 구운 빛, 반 정밀도 실수 텍스처로 올린다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { number } width - 너비.
	 * @param { number } height - 높이.
	 * @param { Float32Array } colorData - 텍셀마다 RGBA 실수 넷. (선형, 첫 줄이 V 0, 알파는 쓰지 않는다)
	 * @param { Uint8Array | null } [directionData] - 텍셀마다 RGBA 바이트 넷. (벡터 = (바이트 - 128) / 127, 알파 255, 없으면 null)
	 * @returns { Lightmap } 라이트맵.
	 */
	static createFromPixels(webGL2RenderingContext, width, height, colorData, directionData = null) {
		if (colorData.length !== width * height * 4 || (directionData !== null && directionData.length !== width * height * 4)) {
			throw new System.Error(`Lightmap: 화소 수가 크기와 맞지 않는다. (${width} x ${height}, 실수 ${colorData.length} 개)`);
		}
		const colorTexture = createLightmapTexture(webGL2RenderingContext, () => {
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA16F, width, height, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.FLOAT, colorData);
		});
		const directionTexture = directionData === null ? null : createLightmapTexture(webGL2RenderingContext, () => {
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA8, width, height, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, directionData);
		});
		return new Lightmap(webGL2RenderingContext, colorTexture, directionTexture, width, height);
	}

	//==============================================================================
	// 파일의 바이트로 짓기. (색은 KTX2 의 RGBA16F 나 RGBM 그림, 방향은 그림)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { Uint8Array } colorBytes - 색 파일. (KTX2 면 실수, 아니면 RGBM 그림)
	 * @param { Uint8Array | null } [directionBytes] - 방향 그림. (없으면 null)
	 * @param { number } [rgbmRange] - 색이 RGBM 그림일 때의 범위. (기본 1)
	 * @returns { Promise<Lightmap> } 라이트맵. (읽지 못하면 까닭을 담은 오류로 거절된다)
	 */
	static async createFromBytes(webGL2RenderingContext, colorBytes, directionBytes = null, rgbmRange = 1) {
		const isHdr = CompressedTexture.isCompressedTextureBytes(colorBytes);
		const compressedTexture = isHdr ? await CompressedTexture.createFromBytes(colorBytes) : null;
		if (compressedTexture !== null && compressedTexture.getFormat() !== CompressedTextureFormat.rgba16Float) {
			throw new System.Error(`Lightmap: 라이트맵의 KTX2 는 반 정밀도 실수(rgba16Float)여야 한다. (${compressedTexture.getFormat()})`);
		}
		const colorBitmap = isHdr ? null : await decodeStraightImage(new System.Blob([colorBytes]), BITMAP_OPTIONS);
		const directionBitmap = directionBytes === null ? null : await decodeStraightImage(new System.Blob([directionBytes]), BITMAP_OPTIONS);
		const uploadBitmap = (bitmap) => {
			runWithFileColors(webGL2RenderingContext, bitmap, () => webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA8, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, bitmap));
			bitmap.close();
		};
		const width = isHdr ? compressedTexture.getWidth() : colorBitmap.width;
		const height = isHdr ? compressedTexture.getHeight() : colorBitmap.height;
		const colorTexture = createLightmapTexture(webGL2RenderingContext, () => (isHdr ? compressedTexture.uploadToBoundTexture(webGL2RenderingContext, false) : uploadBitmap(colorBitmap)));
		const directionTexture = directionBitmap === null ? null : createLightmapTexture(webGL2RenderingContext, () => uploadBitmap(directionBitmap));
		return new Lightmap(webGL2RenderingContext, colorTexture, directionTexture, width, height, isHdr ? 0 : rgbmRange);
	}

	//==============================================================================
	// 지우기. (텍스처 둘)
	//==============================================================================
	destroy() {
		this.#webGL2RenderingContext.deleteTexture(this.#colorTexture);
		if (this.#directionTexture !== null) {
			this.#webGL2RenderingContext.deleteTexture(this.#directionTexture);
			this.#directionTexture = null;
		}
	}

	//==============================================================================
	// 색 텍스처 반환.
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 텍스처.
	 */
	getColorTexture() {
		return this.#colorTexture;
	}

	//==============================================================================
	// 방향 텍스처 반환.
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 텍스처. (없으면 null)
	 */
	getDirectionTexture() {
		return this.#directionTexture;
	}

	//==============================================================================
	// 너비 반환.
	//==============================================================================
	/**
	 * @returns { number } 텍셀 수.
	 */
	getWidth() {
		return this.#width;
	}

	//==============================================================================
	// 높이 반환.
	//==============================================================================
	/**
	 * @returns { number } 텍셀 수.
	 */
	getHeight() {
		return this.#height;
	}

	//==============================================================================
	// RGBM 의 범위 반환.
	//==============================================================================
	/**
	 * @returns { number } 범위. (실수 텍스처면 0)
	 */
	getRgbmRange() {
		return this.#rgbmRange;
	}
}


//==============================================================================
// 구운 결과. (굽는 도구 tools/lightbaker 가 낸 폴더 하나, 라이트맵 목록과 물체마다의 자리와 라이트 프로브)
// - 자료의 꼴: { kind: "lightmapBake", version: 1, lightmaps: [{ width, height, color, colorRgbm, rgbmRange, direction }], objects: [{ name, mesh, lightmapIndex, lightmapScaleOffset }],
//   meshes: [{ name, sourceVertices, uv1, indices } 나 { name, file }], lightProbes: 파일 이름이나 null }
// - 물체의 이름으로 그리기 꼴을 받는다. (readDrawOptions) 라이트맵을 받지 않는 물체면 빈 꼴이다.
// - 두 번째 UV 가 없던 모형은 도구가 펼친다. 펼치면 조각의 경계에서 꼭짓점이 갈라지니 readMeshArrays 로 옮긴 배열을 모형으로 올린다. (세모의 차례는 그대로라 materialRanges 도 그대로다)
//   glTF 파일로 구운 모형은 도구가 TEXCOORD_1 을 넣은 파일을 새로 쓴다. readMeshFileName 이 그 이름을 주고, 원래 파일 대신 그것을 읽는다.
// - 색 파일은 품질 항목 lightmapHdr 을 따라 고른다. (참이면 KTX2, 거짓이면 RGBM 그림, 옵션 isHdr 로 정할 수도 있다)
//==============================================================================
/**
 * @example <caption>구운 폴더를 읽어 장면에 걸기</caption>
 * import { LightmapBake, ToonRenderer } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const response = await fetch("assets/room/lightmap.json");
 * if (response.ok) {
 * 	const bake = await LightmapBake.createFromFiles(webGL2RenderingContext, await response.text(), async (fileName) => new Uint8Array(await (await fetch(`assets/room/${fileName}`)).arrayBuffer()));
 * 	const lightEnvironment = renderer.getLightSet().getLightEnvironment();
 * 	lightEnvironment.setLightmaps(bake.getLightmaps());
 * 	lightEnvironment.setLightProbes(bake.getLightProbes());
 * 	console.log(bake.readDrawOptions("floor"));
 * }
 */
export class LightmapBake extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Array<Lightmap> } */ #lightmaps;
	/** @private @type { Map<string, object> } */ #objectTable; // 물체 이름 → { mesh, lightmapIndex, lightmapScaleOffset }.
	/** @private @type { Map<string, object> } */ #meshTable; // 모형 이름 → { sourceVertices, uv1, indices }.
	/** @private @type { LightProbeGroup | null } */ #lightProbes;

	//==============================================================================
	// 생성. (createFromFiles 가 짓는다, 직접 짓지 않는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { Array<Lightmap> } lightmaps - 라이트맵.
	 * @param { Map<string, object> } objectTable - 물체마다의 자리.
	 * @param { Map<string, object> } meshTable - 도구가 펼친 모형.
	 * @param { LightProbeGroup | null } lightProbes - 라이트 프로브. (없으면 null)
	 */
	constructor(lightmaps, objectTable, meshTable, lightProbes) {
		super();

		this.#lightmaps = lightmaps;
		this.#objectTable = objectTable;
		this.#meshTable = meshTable;
		this.#lightProbes = lightProbes;
	}

	//==============================================================================
	// 구운 파일로 짓기.
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { string } jsonText - lightmap.json 의 글.
	 * @param { Function } readFile - async (파일 이름) → Uint8Array. (같은 폴더의 파일)
	 * @param { object } [options] - 읽는 법. (isHdr 참이면 실수 파일, 거짓이면 RGBM 그림, 기본은 품질 항목 lightmapHdr, 엔진이 없으면 참)
	 * @returns { Promise<LightmapBake> } 결과. (꼴이 다르거나 파일을 읽지 못하면 거절된다)
	 */
	static async createFromFiles(webGL2RenderingContext, jsonText, readFile, options = {}) {
		const data = System.JSON.parse(jsonText);
		if (data === null || data.kind !== LIGHTMAP_BAKE_KIND || data.version !== LIGHTMAP_BAKE_VERSION || !System.Array.isArray(data.lightmaps) || !System.Array.isArray(data.objects)) {
			throw new System.Error("LightmapBake: 구운 결과의 자료가 아니다.");
		}
		const qualitySettings = readEngineQualitySettings();
		const isHdr = options.isHdr !== undefined ? options.isHdr === true : (qualitySettings === null || qualitySettings.getValue(QualityItem.lightmapHdr));
		const lightmaps = [];
		try {
			for (const entry of data.lightmaps) {
				const directionName = entry.direction !== undefined ? entry.direction : null;
				const isEntryHdr = isHdr || typeof entry.colorRgbm !== "string";
				const colorBytes = await readFile(isEntryHdr ? entry.color : entry.colorRgbm);
				lightmaps.push(await Lightmap.createFromBytes(webGL2RenderingContext, colorBytes, directionName !== null ? await readFile(directionName) : null, entry.rgbmRange));
			}
			const lightProbes = typeof data.lightProbes === "string" ? LightProbeGroup.createFromJsonText(new System.TextDecoder().decode(await readFile(data.lightProbes))) : null;
			const objectTable = new System.Map(data.objects.map((entry) => [entry.name, entry]));
			const meshTable = new System.Map((data.meshes !== undefined ? data.meshes : []).map((entry) => [entry.name, entry]));
			return new LightmapBake(lightmaps, objectTable, meshTable, lightProbes);
		}
		catch (error) {
			lightmaps.forEach((lightmap) => lightmap.destroy());
			throw error;
		}
	}

	//==============================================================================
	// 지우기. (라이트맵 텍스처와 프로브)
	//==============================================================================
	destroy() {
		this.#lightmaps.forEach((lightmap) => lightmap.destroy());
		this.#lightmaps = [];
		if (this.#lightProbes !== null) {
			this.#lightProbes.destroy();
			this.#lightProbes = null;
		}
	}

	//==============================================================================
	// 라이트맵 목록 반환. (LightEnvironment.setLightmaps 에 준다)
	//==============================================================================
	/**
	 * @returns { Array<Lightmap> } 라이트맵. (물체의 lightmapIndex 가 자리)
	 */
	getLightmaps() {
		return this.#lightmaps;
	}

	//==============================================================================
	// 구운 라이트 프로브 반환. (LightEnvironment.setLightProbes 에 준다)
	//==============================================================================
	/**
	 * @returns { LightProbeGroup | null } 프로브 무리. (굽지 않았으면 null)
	 */
	getLightProbes() {
		return this.#lightProbes;
	}

	//==============================================================================
	// 물체 이름 목록 반환. (구운 차례)
	//==============================================================================
	/**
	 * @returns { Array<string> } 이름.
	 */
	getObjectNameList() {
		return System.Array.from(this.#objectTable.keys());
	}

	//==============================================================================
	// 물체의 그리기 꼴 읽기. (drawMesh 나 DrawQueue3D.addMesh 의 꼴에 펼쳐 넣는다)
	//==============================================================================
	/**
	 * @param { string } name - 구울 때의 물체 이름.
	 * @returns { object } { isLightmapStatic, lightmapIndex, lightmapScaleOffset }. (라이트맵을 받지 않는 물체거나 없는 이름이면 빈 꼴)
	 */
	readDrawOptions(name) {
		const entry = this.#objectTable.get(name);
		if (entry === undefined || !(entry.lightmapIndex >= 0)) {
			return {};
		}
		return { isLightmapStatic: true, lightmapIndex: entry.lightmapIndex, lightmapScaleOffset: entry.lightmapScaleOffset.slice() };
	}

	//==============================================================================
	// 도구가 펼친 두 번째 UV 를 모형 배열에 입히기. (펼치지 않은 모형이면 받은 배열 그대로)
	// - 조각의 경계에서 갈라진 꼭짓점을 원래 꼭짓점의 값으로 채운다. 세모의 차례와 번호 수는 그대로다. 바깥선 껍데기는 라이트맵을 받지 않아 고치지 않는다.
	//==============================================================================
	/**
	 * @param { string } meshName - 구울 때의 모형 이름. (LightBakeScene.addMesh 의 이름)
	 * @param { object } arrays - MeshBuilder.readArrays 의 꼴. (구울 때 준 것과 같은 배열)
	 * @returns { object } 두 번째 UV 를 입힌 배열.
	 */
	readMeshArrays(meshName, arrays) {
		const entry = this.#meshTable.get(meshName);
		if (entry === undefined) {
			return arrays;
		}
		if (entry.file !== undefined) {
			throw new System.Error(`LightmapBake: 모형 ${meshName} 은 파일로 구웠다. readMeshFileName 의 파일(${entry.file})을 읽는다.`);
		}
		const sourceVertices = entry.sourceVertices;
		const vertexCount = sourceVertices.length;
		const sourceVertexCount = arrays.vertexData.length / VERTEX_FLOAT_COUNT;
		if (entry.indices.length !== arrays.indexData.length || sourceVertices.some((sourceIndex) => sourceIndex >= sourceVertexCount)) {
			throw new System.Error(`LightmapBake: 모형 ${meshName} 이 구울 때와 다르다. (번호 ${arrays.indexData.length} 개, 구울 때 ${entry.indices.length} 개)`);
		}
		const gather = (values, itemSize) => {
			const isPresent = values !== undefined && values !== null && values.length >= sourceVertexCount * itemSize;
			if (!isPresent) {
				return null;
			}
			const result = new System.Float32Array(vertexCount * itemSize);
			for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
				const sourceOffset = sourceVertices[vertexIndex] * itemSize;
				for (let itemIndex = 0; itemIndex < itemSize; ++itemIndex) {
					result[vertexIndex * itemSize + itemIndex] = values[sourceOffset + itemIndex];
				}
			}
			return result;
		};
		const uvData = gather(arrays.uvData, 2);
		return {
			...arrays,
			vertexData: gather(arrays.vertexData, VERTEX_FLOAT_COUNT),
			indexData: new System.Uint32Array(entry.indices),
			uvData: uvData !== null ? uvData : new System.Float32Array(vertexCount * 2),
			uv1Data: new System.Float32Array(entry.uv1),
		};
	}

	//==============================================================================
	// 도구가 두 번째 UV 를 넣어 새로 쓴 glTF 파일의 이름 읽기. (원래 파일 대신 이것을 SkinnedModel 로 읽는다)
	//==============================================================================
	/**
	 * @param { string } meshName - 구울 때의 모형 이름. (LightBakeScene.addMeshFile 의 이름)
	 * @returns { string | null } 구운 폴더 안의 파일 이름. (파일이 이미 두 번째 UV 를 가졌거나 배열로 구운 모형이면 null)
	 */
	readMeshFileName(meshName) {
		const entry = this.#meshTable.get(meshName);
		return entry !== undefined && entry.file !== undefined ? entry.file : null;
	}
}
