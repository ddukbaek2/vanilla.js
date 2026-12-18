//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { QualityItem, readEngineQualitySettings } from "../core/qualitysettings.js";


//==============================================================================
// 텍스처 품질. (품질 항목 textureAnisotropy, textureMipmapLimit 를 엔진이 지은 밉맵 텍스처에 건다, 러스트 판 texturequality.rs)
// - 이방성: 품질 0 이면 텍스처마다 준 값(이미지 서술의 anisotropy, 0 이면 걸지 않음), 1 이면 끔, 2 ~ 16 이면 그 값으로 강제. (기기 한도로 자른다)
// - 해상도 한계: 텍스처의 TEXTURE_BASE_LEVEL 을 한계만큼 올려 큰 밉 단계를 건너뛴다. (0 온 해상도, 1 반, 2 사분의 일, 3 팔분의 일, 밉 단계 수를 넘지 않는다)
//   그림은 다 올린 채 두고 읽는 단계만 바꾸므로 이미 올린 텍스처에도 바로 걸리고 되돌릴 수 있다. GPU 메모리는 줄지 않고 읽는 해상도와 대역폭이 준다.
// - 올릴 때 지금 값을 걸고, 들고 있는 텍스처(TextureQualityTracker)는 프레임 입구에서 바뀜 차례 번호가 달라졌을 때 다시 건다.
//==============================================================================


//==============================================================================
// 텍스처에 걸 이방성 반환.
//==============================================================================
/**
 * @param { number } requestedAnisotropy - 텍스처마다 준 이방성. (0 이면 걸지 않음, 음수면 이방성을 쓰지 않는 텍스처라 강제도 하지 않음, 가까운 화소 거르기 같은 것)
 * @param { number } anisotropyQuality - 품질 항목 textureAnisotropy. (0 텍스처마다, 1 끔, 2 ~ 16 강제)
 * @returns { number } 걸 이방성. (0 이면 걸지 않는다, 1 이면 끈다)
 * @example <caption>품질 단계별 이방성</caption>
 * import { readTextureAnisotropy } from "./src/graphics3d/texturequality.js";
 * if (readTextureAnisotropy(4, 0) !== 4 || readTextureAnisotropy(4, 1) !== 1 || readTextureAnisotropy(0, 8) !== 8) {
 * 	throw new Error("unexpected anisotropy");
 * }
 */
export function readTextureAnisotropy(requestedAnisotropy, anisotropyQuality) {
	if (requestedAnisotropy < 0) {
		return 0;
	}
	if (anisotropyQuality <= 0) {
		return requestedAnisotropy > 0 ? requestedAnisotropy : 0;
	}
	return anisotropyQuality;
}

//==============================================================================
// 텍스처 짓기 옵션의 이방성을 텍스처마다 준 이방성으로 읽기. (가까운 화소 거르기면 -1, 수가 아니거나 1 이하면 0 = 걸지 않음, 아니면 내림한 값)
// - 기기 한도로 자르는 것은 걸 때 한다. (applyBoundTextureQuality) 품질 항목 textureAnisotropy 가 0(텍스처마다)이면 이 값을 쓰고, 1 이나 2 ~ 16 이면 품질이 이긴다.
//==============================================================================
/**
 * @param { boolean } isFiltered - 고르게 읽는 텍스처인지. (false 면 가까운 화소라 이방성을 쓰지 않는다)
 * @param { number | undefined } anisotropy - 옵션으로 받은 이방성. (2 ~ 16 이 흔하다)
 * @returns { number } 텍스처마다 준 이방성. (-1 이방성 안 씀, 0 걸지 않음, 2 이상 그 값)
 */
export function readRequestedTextureAnisotropy(isFiltered, anisotropy) {
	if (!isFiltered) {
		return -1;
	}
	if (typeof anisotropy !== "number" || !System.Number.isFinite(anisotropy) || anisotropy <= 1) {
		return 0;
	}
	return System.Math.floor(anisotropy);
}

//==============================================================================
// 밉 단계 수 반환. (가로, 세로 가운데 긴 쪽을 1 이 될 때까지 반으로 줄인 횟수 + 1)
//==============================================================================
/**
 * @param { number } width - 가로 화소.
 * @param { number } height - 세로 화소.
 * @returns { number } 밉 단계 수. (1x1 이면 1)
 * @example <caption>1024 x 512 는 11 단계</caption>
 * import { readTextureLevelCount } from "./src/graphics3d/texturequality.js";
 * if (readTextureLevelCount(1024, 512) !== 11 || readTextureLevelCount(1, 1) !== 1) {
 * 	throw new Error("unexpected level count");
 * }
 */
export function readTextureLevelCount(width, height) {
	let size = System.Math.max(1, width, height);
	let levelCount = 1;
	while (size > 1) {
		size = System.Math.floor(size / 2);
		++levelCount;
	}
	return levelCount;
}

//==============================================================================
// 지금 묶인 TEXTURE_2D 에 텍스처 품질 걸기. (올릴 때 쓴다, 텍스처를 묶은 채로 부른다)
// - isReapplied 가 false 면 처음 값과 다른 것만 건다. (이방성 0 이면 걸지 않고, 해상도 한계 0 이면 TEXTURE_BASE_LEVEL 을 건드리지 않는다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - GL 컨텍스트.
 * @param { number } requestedAnisotropy - 텍스처마다 준 이방성.
 * @param { number } levelCount - 텍스처의 밉 단계 수.
 * @param { number } anisotropyQuality - 품질 항목 textureAnisotropy.
 * @param { number } mipmapLimit - 품질 항목 textureMipmapLimit.
 * @param { boolean } isReapplied - 다시 걸기인지. (true 면 처음 값으로 되돌리는 것까지 건다)
 */
export function applyBoundTextureQuality(webGL2RenderingContext, requestedAnisotropy, levelCount, anisotropyQuality, mipmapLimit, isReapplied) {
	const anisotropy = readTextureAnisotropy(requestedAnisotropy, anisotropyQuality);
	if (anisotropy > 0 || isReapplied) {
		const anisotropicExtension = webGL2RenderingContext.getExtension("EXT_texture_filter_anisotropic");
		if (anisotropicExtension) {
			const maximumAnisotropy = webGL2RenderingContext.getParameter(anisotropicExtension.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
			webGL2RenderingContext.texParameterf(webGL2RenderingContext.TEXTURE_2D, anisotropicExtension.TEXTURE_MAX_ANISOTROPY_EXT, System.Math.max(1, System.Math.min(anisotropy, maximumAnisotropy)));
		}
	}
	const baseLevel = System.Math.max(0, System.Math.min(mipmapLimit, levelCount - 1));
	if (baseLevel > 0 || isReapplied) {
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_BASE_LEVEL, baseLevel);
	}
}

//==============================================================================
// 지금 품질 값 읽기. (엔진이 없으면 이방성 0, 해상도 한계 0 = 보통)
//==============================================================================
/**
 * @returns { object } { anisotropyQuality, mipmapLimit, changeSerial (엔진이 없으면 -1) }
 */
export function readTextureQuality() {
	const qualitySettings = readEngineQualitySettings();
	if (qualitySettings === null) {
		return { anisotropyQuality: 0, mipmapLimit: 0, changeSerial: -1 };
	}
	return { anisotropyQuality: qualitySettings.getValue(QualityItem.textureAnisotropy), mipmapLimit: qualitySettings.getValue(QualityItem.textureMipmapLimit), changeSerial: qualitySettings.getChangeSerial() };
}

//==============================================================================
// 들고 있는 밉맵 텍스처의 품질 다시 걸기. (Material 의 기본 슬롯 텍스처, ToonRenderer.createTexture 로 지은 텍스처)
// - 텍스처를 지울 때 remove 로 뺀다. 프레임 입구에서 applyIfChanged 를 부르면 바뀜 차례 번호가 달라졌을 때만 다시 건다.
//==============================================================================
/**
 * @example <caption>지은 텍스처를 넣고 프레임 입구에서 다시 걸기</caption>
 * import { TextureQualityTracker } from "./src/graphics3d/texturequality.js";
 * const canvas = document.createElement("canvas");
 * const gl = canvas.getContext("webgl2");
 * const texture = gl.createTexture();
 * gl.bindTexture(gl.TEXTURE_2D, texture);
 * gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(64));
 * gl.generateMipmap(gl.TEXTURE_2D);
 * const tracker = new TextureQualityTracker();
 * tracker.add(texture, 0, 3, -1);
 * tracker.applyIfChanged(gl);
 * tracker.remove(texture);
 * gl.deleteTexture(texture);
 */
export class TextureQualityTracker {
	/** @private @type { Map<WebGLTexture, object> } */ #entryMap; // 텍스처마다 { requestedAnisotropy, levelCount }
	/** @private @type { number } */ #appliedChangeSerial; // 들고 있는 텍스처에 마지막으로 건 품질 설정 바뀜 차례 번호. (-1 이면 아직 없음)

	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		this.#entryMap = new System.Map();
		this.#appliedChangeSerial = -1;
	}

	//==============================================================================
	// 텍스처 넣기. (올릴 때 지금 값을 건 뒤 부른다)
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture - 밉맵 텍스처.
	 * @param { number } requestedAnisotropy - 텍스처마다 준 이방성.
	 * @param { number } levelCount - 밉 단계 수.
	 * @param { number } uploadChangeSerial - 올릴 때 건 값의 바뀜 차례 번호. (readTextureQuality 의 changeSerial)
	 */
	add(texture, requestedAnisotropy, levelCount, uploadChangeSerial) {
		if (this.#entryMap.size === 0) {
			this.#appliedChangeSerial = uploadChangeSerial;
		}
		this.#entryMap.set(texture, { requestedAnisotropy: requestedAnisotropy, levelCount: levelCount });
	}

	//==============================================================================
	// 텍스처 빼기. (지우기 전에 부른다)
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture - 뺄 텍스처.
	 */
	remove(texture) {
		this.#entryMap.delete(texture);
	}

	//==============================================================================
	// 모두 빼기.
	//==============================================================================
	clear() {
		this.#entryMap.clear();
		this.#appliedChangeSerial = -1;
	}

	//==============================================================================
	// 바뀌었으면 다시 걸기. (프레임 입구, 엔진이 없거나 바뀜 차례 번호가 같으면 하지 않는다, 묶인 텍스처는 되돌린다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - GL 컨텍스트.
	 */
	applyIfChanged(webGL2RenderingContext) {
		if (this.#entryMap.size === 0) {
			return;
		}
		const textureQuality = readTextureQuality();
		if (textureQuality.changeSerial < 0 || textureQuality.changeSerial === this.#appliedChangeSerial) {
			return;
		}
		this.#appliedChangeSerial = textureQuality.changeSerial;
		const previousTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D);
		for (const [texture, entry] of this.#entryMap) {
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
			applyBoundTextureQuality(webGL2RenderingContext, entry.requestedAnisotropy, entry.levelCount, textureQuality.anisotropyQuality, textureQuality.mipmapLimit, true);
		}
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, previousTexture);
	}
}
