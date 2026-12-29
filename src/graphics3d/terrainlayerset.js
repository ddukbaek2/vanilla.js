//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { readStraightPixels } from "../core/graphic/browsergraphiclimit.js";
import { ColorSpace } from "../core/graphic/colorspace.js";
import { uploadTerrainTexture } from "./terrain3d.js";
import { TERRAIN_MAXIMUM_LAYERS } from "./terraindata.js";
import { readRequestedTextureAnisotropy, readTextureAnisotropy, readTextureLevelCount, readTextureQuality } from "./texturequality.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const DEFAULT_LAYER_COUNT = 4;
const DEFAULT_TEXTURE_SIZE = 512;
const MAXIMUM_TEXTURE_SIZE = 4096;
// 땅은 비스듬히 보는 면이라 이방성을 기본으로 준다. (품질 항목 textureAnisotropy 가 이긴다)
const DEFAULT_ANISOTROPY = 4;
// 레이어 하나의 유니폼 실수 수. (색 셋과 거칠기, 1 / 타일 크기와 노멀 세기와 금속과 빈칸)
const LAYER_VECTOR_SIZE = 4;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 그림을 정한 크기로 다시 뽑기. (가로 세로를 따로, 세모 필터로, 가장자리는 되풀이로 잇는다)
// - 키우면 두 화소를 섞고 줄이면 덮는 화소를 모두 고르게 모은다. 크기가 같으면 그대로다. 두 엔진이 같은 값을 내게 셈으로 한다.
//==============================================================================
/**
 * @param { { width: number, height: number, data: Uint8Array } } image RGBA 그림.
 * @param { number } size 한 변의 화소 수.
 * @returns { Uint8Array } RGBA size x size.
 * @private
 */
export function resampleTerrainImage(image, size) {
	if (image.width === size && image.height === size) {
		return image.data;
	}
	const resampleAxis = (source, sourceCount, lineCount, sourceStride, lineStride, targetStride, targetLineStride, target) => {
		const scale = sourceCount / size;
		const support = System.Math.max(scale, 1);
		for (let index = 0; index < size; ++index) {
			const center = (index + 0.5) * scale - 0.5;
			const first = System.Math.ceil(center - support);
			const last = System.Math.floor(center + support);
			let weightSum = 0;
			for (let sample = first; sample <= last; ++sample) {
				weightSum += System.Math.max(1 - System.Math.abs(sample - center) / support, 0);
			}
			for (let line = 0; line < lineCount; ++line) {
				for (let channel = 0; channel < 4; ++channel) {
					let sum = 0;
					for (let sample = first; sample <= last; ++sample) {
						const wrapped = ((sample % sourceCount) + sourceCount) % sourceCount;
						sum += source[wrapped * sourceStride + line * lineStride + channel] * System.Math.max(1 - System.Math.abs(sample - center) / support, 0);
					}
					target[index * targetStride + line * targetLineStride + channel] = sum / weightSum;
				}
			}
		}
	};
	const middle = new System.Float64Array(size * image.height * 4);
	resampleAxis(image.data, image.width, image.height, 4, image.width * 4, 4, size * 4, middle);
	const values = new System.Float64Array(size * size * 4);
	resampleAxis(middle, image.height, size, size * 4, 4, size * 4, 4, values);
	const result = new System.Uint8Array(size * size * 4);
	for (let index = 0; index < result.length; ++index) {
		result[index] = System.Math.floor(values[index] + 0.5);
	}
	return result;
}

//==============================================================================
// 그림을 RGBA 바이트로 읽기. (바이트를 든 것은 그대로, 그 밖의 그림은 알파를 곱하지 않은 색으로 읽는다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext GL 컨텍스트.
 * @param { object | null | undefined } image { width, height, data } 나 ImageBitmap, 이미지, 캔버스.
 * @returns { { width: number, height: number, data: Uint8Array } | null } RGBA 그림. (없거나 크기가 맞지 않으면 null)
 */
function readImage(webGL2RenderingContext, image) {
	if (image === null || image === undefined || !(image.width > 0) || !(image.height > 0)) {
		return null;
	}
	if (System.ArrayBuffer.isView(image.data)) {
		const data = new System.Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
		return data.length === image.width * image.height * 4 ? { width: image.width, height: image.height, data: data } : null;
	}
	return readStraightPixels(webGL2RenderingContext, image);
}


//==============================================================================
// 지형 레이어 묶음. (흙, 풀, 바위 같은 레이어마다의 그림과 값, 유니티 TerrainLayer 를 모은 것)
// - 지형 재질(TerrainMaterial, TerrainToonMaterial)이 읽는다. 여러 재질과 여러 지형이 하나를 나눠 쓴다.
// - 레이어는 4 개가 기본이고 16 개까지다. 모든 레이어의 그림이 배열 텍스처 두 장(색과 높이, 노멀과 거칠기와 가려짐)에 들어 레이어가 늘어도 텍스처 칸을 더 쓰지 않는다.
//   그래서 그림의 크기는 모두 textureSize 하나다. 크기가 다른 그림은 다시 뽑는다. (같은 크기로 주는 것이 가장 또렷하다)
// - 그림은 지형 위에서 내려다본 것이다. 그림의 오른쪽이 +x, 위쪽이 -z 이고 tileSize 미터마다 되풀이한다. 노멀 그림은 초록이 그림의 위쪽이다. (OpenGL 꼴)
//==============================================================================
/**
 * @example <caption>색만 다른 레이어 둘</caption>
 * import { TerrainLayerSet, ToonRenderer } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const layerSet = new TerrainLayerSet(renderer, { layerCount: 2, textureSize: 4 });
 * layerSet.setLayer(0, { color: [0.1, 0.3, 0.05], roughness: 0.9 });
 * layerSet.setLayer(1, { color: [0.4, 0.35, 0.3], roughness: 0.7, tileSize: 6 });
 * console.log(layerSet.getLayer(1).tileSize);
 * layerSet.destroy();
 */
export class TerrainLayerSet extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { object } */ #renderer;
	/** @private @type { number } */ #layerCount;
	/** @private @type { number } */ #textureSize;
	/** @private @type { number } */ #anisotropy;
	/** @private @type { Array<object> } */ #layerList;
	/** @private @type { Float32Array } */ #layerColors;
	/** @private @type { Float32Array } */ #layerSettings;
	/** @private @type { number } */ #version; // 유니폼 값이 바뀔 때마다 오른다.
	/** @private @type { WebGLTexture } */ #colorTexture;
	/** @private @type { WebGLTexture } */ #detailTexture;
	/** @private @type { boolean } */ #isMipmapDirty;
	/** @private @type { number } */ #qualitySerial;

	//==============================================================================
	// 생성. (모든 레이어가 흰색, 거칠기 1, 평평한 노멀이다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } renderer ToonRenderer.
	 * @param { object } [options] 묶음의 값. ({ layerCount = 4 (1 ~ 16), textureSize = 512 (그림 한 변의 화소, 1 ~ 4096), anisotropy = 4 (이방성, 1 이면 끔, 품질 항목 textureAnisotropy 가 이긴다) })
	 */
	constructor(renderer, options = {}) {
		super();

		this.#renderer = renderer;
		this.#layerCount = System.Math.floor(System.Math.max(1, System.Math.min(options.layerCount !== undefined ? options.layerCount : DEFAULT_LAYER_COUNT, TERRAIN_MAXIMUM_LAYERS)));
		this.#textureSize = System.Math.floor(System.Math.max(1, System.Math.min(options.textureSize !== undefined ? options.textureSize : DEFAULT_TEXTURE_SIZE, MAXIMUM_TEXTURE_SIZE)));
		this.#anisotropy = readRequestedTextureAnisotropy(true, options.anisotropy !== undefined ? options.anisotropy : DEFAULT_ANISOTROPY);
		this.#layerColors = new System.Float32Array(this.#layerCount * LAYER_VECTOR_SIZE);
		this.#layerSettings = new System.Float32Array(this.#layerCount * LAYER_VECTOR_SIZE);
		this.#version = 1;
		this.#qualitySerial = -2;
		this.#colorTexture = this.createArrayTexture(true);
		this.#detailTexture = this.createArrayTexture(false);
		this.#layerList = [];
		for (let index = 0; index < this.#layerCount; ++index) {
			this.#layerList.push({ tileSize: 4, color: [1, 1, 1], roughness: 1, metallic: 0, normalScale: 1 });
			this.writeLayerValues(index);
			this.setLayerColorImages(index, null, null);
			this.setLayerDetailImages(index, null, null);
		}
	}

	//==============================================================================
	// 배열 텍스처 짓기. (선형 색 공간의 색은 sRGB 형식, renderer.createTexture 와 같은 규칙)
	//==============================================================================
	/**
	 * @param { boolean } isColorData 색 그림인지.
	 * @returns { WebGLTexture } 텍스처.
	 * @private
	 */
	createArrayTexture(isColorData) {
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		const texture = webGL2RenderingContext.createTexture();
		uploadTerrainTexture(webGL2RenderingContext, () => {
			const target = webGL2RenderingContext.TEXTURE_2D_ARRAY;
			const internalFormat = isColorData && this.#renderer.getColorSpace() === ColorSpace.linear ? webGL2RenderingContext.SRGB8_ALPHA8 : webGL2RenderingContext.RGBA8;
			webGL2RenderingContext.bindTexture(target, texture);
			webGL2RenderingContext.texStorage3D(target, readTextureLevelCount(this.#textureSize, this.#textureSize), internalFormat, this.#textureSize, this.#textureSize, this.#layerCount);
			webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR_MIPMAP_LINEAR);
			webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
			webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.REPEAT);
			webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.REPEAT);
			webGL2RenderingContext.bindTexture(target, null);
		});
		return texture;
	}

	//==============================================================================
	// 레이어 바꾸기. (준 칸만 바꾼다, 그림을 null 로 주면 뺀다)
	//==============================================================================
	/**
	 * @param { number } index 레이어 번호. (0 ~ getLayerCount() - 1, 밖이면 무시한다)
	 * @param { object } values 바꿀 칸. ({ tileSize (그림 하나가 덮는 미터, 0 보다 큼, 처음 4), color ([r, g, b] 선형, 색 그림에 곱한다, 처음 흰색), roughness (0 ~ 1, 거칠기 그림에 곱한다, 처음 1), metallic (0 ~ 1, 처음 0), normalScale (노멀 그림의 세기, 처음 1),
	 *   baseColorImage (색, sRGB), heightImage (빨강이 높이, 높이 기준 섞기가 쓴다, 없으면 1), normalImage (노멀, 초록이 위), occlusionRoughnessImage (빨강이 가려짐, 초록이 거칠기, glTF 의 꼴, 없으면 1) }. 그림은 { width, height, data (RGBA 바이트) } 나 ImageBitmap, 이미지, 캔버스.
	 *   색과 높이, 노멀과 가려짐과 거칠기는 짝마다 한 장에 담기니 짝의 하나를 바꿀 때 다른 하나도 같이 준다. 주지 않은 쪽은 없는 것으로 친다.)
	 * @example <caption>그림을 넣은 레이어</caption>
	 * import { TerrainLayerSet, ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const layerSet = new TerrainLayerSet(renderer, { textureSize: 2 });
	 * const baseColorImage = { width: 2, height: 2, data: new Uint8Array([90, 120, 40, 255, 70, 100, 30, 255, 70, 100, 30, 255, 90, 120, 40, 255]) };
	 * layerSet.setLayer(0, { baseColorImage: baseColorImage, tileSize: 2 });
	 */
	setLayer(index, values) {
		const layer = this.#layerList[index];
		if (layer === undefined) {
			return;
		}
		const readUnit = (value, fallback) => typeof value === "number" && value >= 0 ? System.Math.min(value, 1) : fallback;
		if (values.tileSize > 0 && values.tileSize < System.Infinity) {
			layer.tileSize = values.tileSize;
		}
		if (values.color !== undefined) {
			layer.color = [values.color[0], values.color[1], values.color[2]];
		}
		if (typeof values.normalScale === "number" && System.Number.isFinite(values.normalScale)) {
			layer.normalScale = values.normalScale;
		}
		layer.roughness = readUnit(values.roughness, layer.roughness);
		layer.metallic = readUnit(values.metallic, layer.metallic);
		this.writeLayerValues(index);
		if (values.baseColorImage !== undefined || values.heightImage !== undefined) {
			this.setLayerColorImages(index, values.baseColorImage, values.heightImage);
		}
		if (values.normalImage !== undefined || values.occlusionRoughnessImage !== undefined) {
			this.setLayerDetailImages(index, values.normalImage, values.occlusionRoughnessImage);
		}
	}

	//==============================================================================
	// 레이어의 값 반환.
	//==============================================================================
	/**
	 * @param { number } index 레이어 번호.
	 * @returns { { tileSize: number, color: number[], roughness: number, metallic: number, normalScale: number } | null } 값의 사본. (없는 번호면 null)
	 */
	getLayer(index) {
		const layer = this.#layerList[index];
		if (layer === undefined) {
			return null;
		}
		return { tileSize: layer.tileSize, color: [layer.color[0], layer.color[1], layer.color[2]], roughness: layer.roughness, metallic: layer.metallic, normalScale: layer.normalScale };
	}

	//==============================================================================
	// 유니폼에 올릴 값 쓰기.
	//==============================================================================
	/**
	 * @param { number } index 레이어 번호.
	 * @private
	 */
	writeLayerValues(index) {
		const layer = this.#layerList[index];
		const offset = index * LAYER_VECTOR_SIZE;
		this.#layerColors.set([layer.color[0], layer.color[1], layer.color[2], layer.roughness], offset);
		this.#layerSettings.set([1 / layer.tileSize, layer.normalScale, layer.metallic, 0], offset);
		this.#version += 1;
	}

	//==============================================================================
	// 레이어의 색과 높이 그림 바꾸기. (setLayer 의 baseColorImage 와 heightImage, 한 장에 담겨 같이 바뀐다)
	//==============================================================================
	/**
	 * @param { number } index 레이어 번호. (밖이면 무시한다)
	 * @param { object | null | undefined } baseColorImage 색 그림. (sRGB, 없으면 흰색)
	 * @param { object | null | undefined } heightImage 높이 그림. (빨강이 높이, 없으면 1)
	 */
	setLayerColorImages(index, baseColorImage, heightImage) {
		if (this.#layerList[index] === undefined) {
			return;
		}
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		const colorImage = readImage(webGL2RenderingContext, baseColorImage);
		const redImage = readImage(webGL2RenderingContext, heightImage);
		const size = this.#textureSize;
		const texels = new System.Uint8Array(size * size * 4).fill(255);
		const colors = colorImage !== null ? resampleTerrainImage(colorImage, size) : null;
		const heights = redImage !== null ? resampleTerrainImage(redImage, size) : null;
		for (let offset = 0; offset < texels.length; offset += 4) {
			if (colors !== null) {
				texels[offset] = colors[offset];
				texels[offset + 1] = colors[offset + 1];
				texels[offset + 2] = colors[offset + 2];
			}
			if (heights !== null) {
				texels[offset + 3] = heights[offset];
			}
		}
		this.uploadLayer(this.#colorTexture, index, texels);
	}

	//==============================================================================
	// 레이어의 노멀과 가려짐과 거칠기 그림 바꾸기. (setLayer 의 normalImage 와 occlusionRoughnessImage, 한 장에 담겨 같이 바뀐다)
	//==============================================================================
	/**
	 * @param { number } index 레이어 번호. (밖이면 무시한다)
	 * @param { object | null | undefined } normalImage 노멀 그림. (초록이 위, 없으면 평평하다)
	 * @param { object | null | undefined } occlusionRoughnessImage 가려짐(빨강)과 거칠기(초록) 그림. (없으면 1)
	 */
	setLayerDetailImages(index, normalImage, occlusionRoughnessImage) {
		if (this.#layerList[index] === undefined) {
			return;
		}
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		const slopeImage = readImage(webGL2RenderingContext, normalImage);
		const surfaceImage = readImage(webGL2RenderingContext, occlusionRoughnessImage);
		const size = this.#textureSize;
		const texels = new System.Uint8Array(size * size * 4).fill(255);
		const normals = slopeImage !== null ? resampleTerrainImage(slopeImage, size) : null;
		const surfaces = surfaceImage !== null ? resampleTerrainImage(surfaceImage, size) : null;
		for (let offset = 0; offset < texels.length; offset += 4) {
			texels[offset] = normals !== null ? normals[offset] : 128;
			texels[offset + 1] = normals !== null ? normals[offset + 1] : 128;
			if (surfaces !== null) {
				texels[offset + 2] = surfaces[offset + 1];
				texels[offset + 3] = surfaces[offset];
			}
		}
		this.uploadLayer(this.#detailTexture, index, texels);
	}

	//==============================================================================
	// 배열의 한 장 올리기. (밉맵은 다음에 묶을 때 한 번 짓는다)
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture 배열 텍스처.
	 * @param { number } index 레이어 번호.
	 * @param { Uint8Array } texels RGBA.
	 * @private
	 */
	uploadLayer(texture, index, texels) {
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		uploadTerrainTexture(webGL2RenderingContext, () => {
			const target = webGL2RenderingContext.TEXTURE_2D_ARRAY;
			webGL2RenderingContext.bindTexture(target, texture);
			webGL2RenderingContext.texSubImage3D(target, 0, 0, 0, index, this.#textureSize, this.#textureSize, 1, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, texels);
			webGL2RenderingContext.bindTexture(target, null);
		});
		this.#isMipmapDirty = true;
	}

	//==============================================================================
	// 그리기 전에 밉맵과 품질 맞추기. (그림이나 엔진 품질 설정이 바뀐 때만 한다)
	//==============================================================================
	/**
	 * @private
	 */
	prepareTextures() {
		const textureQuality = readTextureQuality();
		const isQualityChanged = this.#qualitySerial !== textureQuality.changeSerial;
		if (!this.#isMipmapDirty && !isQualityChanged) {
			return;
		}
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		const target = webGL2RenderingContext.TEXTURE_2D_ARRAY;
		const anisotropicExtension = webGL2RenderingContext.getExtension("EXT_texture_filter_anisotropic");
		uploadTerrainTexture(webGL2RenderingContext, () => {
			for (const texture of [this.#colorTexture, this.#detailTexture]) {
				webGL2RenderingContext.bindTexture(target, texture);
				if (this.#isMipmapDirty) {
					webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_BASE_LEVEL, 0);
					webGL2RenderingContext.generateMipmap(target);
				}
				webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_BASE_LEVEL, System.Math.max(0, System.Math.min(textureQuality.mipmapLimit, readTextureLevelCount(this.#textureSize, this.#textureSize) - 1)));
				if (anisotropicExtension) {
					const maximumAnisotropy = webGL2RenderingContext.getParameter(anisotropicExtension.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
					const anisotropy = readTextureAnisotropy(this.#anisotropy, textureQuality.anisotropyQuality);
					webGL2RenderingContext.texParameterf(target, anisotropicExtension.TEXTURE_MAX_ANISOTROPY_EXT, System.Math.max(1, System.Math.min(anisotropy, maximumAnisotropy)));
				}
			}
			webGL2RenderingContext.bindTexture(target, null);
		});
		this.#isMipmapDirty = false;
		this.#qualitySerial = textureQuality.changeSerial;
	}

	//==============================================================================
	// 레이어 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 레이어 수.
	 */
	getLayerCount() {
		return this.#layerCount;
	}

	//==============================================================================
	// 그림 한 변의 화소 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 화소 수.
	 */
	getTextureSize() {
		return this.#textureSize;
	}

	//==============================================================================
	// 값이 바뀐 차례 반환. (재질이 유니폼을 다시 올릴지 본다)
	//==============================================================================
	/**
	 * @returns { number } 바뀔 때마다 오르는 수.
	 */
	getVersion() {
		return this.#version;
	}

	//==============================================================================
	// 색과 높이의 배열 텍스처 반환.
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 텍스처. (RGB 색, A 높이)
	 */
	getColorTexture() {
		return this.#colorTexture;
	}

	//==============================================================================
	// 노멀과 거칠기와 가려짐의 배열 텍스처 반환.
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 텍스처. (RG 노멀, B 거칠기, A 가려짐)
	 */
	getDetailTexture() {
		return this.#detailTexture;
	}

	//==============================================================================
	// 유니폼에 올릴 레이어 색과 거칠기.
	//==============================================================================
	/**
	 * @returns { Float32Array } 레이어마다 [r, g, b, 거칠기].
	 * @private
	 */
	readLayerColors() {
		return this.#layerColors;
	}

	//==============================================================================
	// 유니폼에 올릴 레이어 값.
	//==============================================================================
	/**
	 * @returns { Float32Array } 레이어마다 [1 / 타일 크기, 노멀 세기, 금속, 0].
	 * @private
	 */
	readLayerSettings() {
		return this.#layerSettings;
	}

	//==============================================================================
	// 파괴. (텍스처를 지운다)
	//==============================================================================
	destroy() {
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		webGL2RenderingContext.deleteTexture(this.#colorTexture);
		webGL2RenderingContext.deleteTexture(this.#detailTexture);
	}
}
