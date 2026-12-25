//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { reportShaderBuildFailure } from "../core/graphic/shaderprogram.js";
import { QualityItem, readEngineQualitySettings } from "../core/qualitysettings.js";
import { CubeMapFilter } from "./cubemapfilter.js";
import { SphericalHarmonics } from "./sphericalharmonics.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 환경의 원본 꼴. (SkyRenderer 가 배경을 그리는 길을 고른다)
export const EnvironmentSource = System.Object.freeze({
	equirectangular: "equirectangular", // 정거 원통 그림 한 장.
	cube: "cube", // 여섯 장으로 지은 큐브.
	sky: "sky", // 절차 하늘.
});

// 엔진이 없을 때의 반사 큐브 한 변. (품질 보통과 같다)
const DEFAULT_REFLECTION_RESOLUTION = 128;

// 반사 큐브 한 변의 범위.
const REFLECTION_RESOLUTION_MINIMUM = 16;
const REFLECTION_RESOLUTION_MAXIMUM = 1024;

// 화소를 CPU 가 갖지 않은 원본을 환경광으로 투영할 때 읽는 큐브 한 변.
const IRRADIANCE_CUBE_SIZE = 16;

// RGBA16F 에 담기는 가장 큰 값.
const HALF_FLOAT_MAXIMUM = 65504;


//==============================================================================
// 2 의 거듭제곱으로 내리기. (반사 큐브 한 변의 범위 안)
//==============================================================================
/**
 * @param { number } resolution - 한 변.
 * @returns { number } 16 ~ 1024 의 2 의 거듭제곱.
 */
function readReflectionResolution(resolution) {
	const limited = System.Math.max(REFLECTION_RESOLUTION_MINIMUM, System.Math.min(REFLECTION_RESOLUTION_MAXIMUM, resolution));
	return System.Math.pow(2, System.Math.floor(System.Math.log2(limited)));
}

//==============================================================================
// 밉 끝까지의 수.
//==============================================================================
/**
 * @param { number } size - 밉 0 의 긴 변.
 * @returns { number } 밉 수.
 */
function readFullLevelCount(size) {
	return System.Math.floor(System.Math.log2(size)) + 1;
}


//==============================================================================
// 환경맵. (장면을 둘러싼 빛, 확산 바탕빛과 거칠기마다의 반사, 배경의 재료)
// - 원본은 넷 가운데 하나다. 래디언스 .hdr 의 정거 원통 그림(createFromHdrImage), 보통 그림의 정거 원통(createFromImage), 안에서 본 여섯 장(createFromCubeImages), 절차 하늘(createFromSky).
//   정거 원통 그림의 가운데가 앞(-z), 오른쪽이 +x, 맨 윗줄이 위(+y)다. 여섯 장은 오른쪽(+x), 왼쪽, 위, 아래, 앞(-z), 뒤(+z) 차례이고 보통의 스카이박스 그림(안에서 본 모습, 글자가 바로 보이는 것) 그대로다.
//   보통 그림의 색은 sRGB 로 보고 GPU 가 선형으로 푼다.
// - LightEnvironment.setEnvironmentMap 에 주면 그 장면 빛을 받는 LitMaterial 이 환경광과 반사를 받는다. 돌림, 노출, 반사 세기는 장면 빛의 값이라 환경맵 하나를 여러 장면 빛이 다르게 쓴다.
// - 확산 바탕빛은 구면 조화 함수(SphericalHarmonics) 하나로 담는다. .hdr 과 절차 하늘은 CPU 가 화소와 식에서 바로 셈하고, 그 밖은 작은 큐브(16 x 16)를 GPU 로 그려 한 번 읽는다.
// - 반사는 거칠기마다 GGX 로 거른 큐브맵(RGBA16F, 한 변이 8 이 될 때까지의 밉)이다. 한 변은 품질 항목 environmentReflectionResolution 을 따른다. (resolution 을 주면 그 값, 16 ~ 1024)
//   품질 항목 environmentReflection 이 거짓(낮음)이면 짓지 않는다. 장면 빛은 확산 바탕빛으로 반사를 대신한다.
// - 짓기는 렌더러가 프레임을 시작할 때 저절로 한다. 처음 쓰기 전에 끝내려면 build 를 부른다. setUpdateStepCount 를 주면 프레임마다 그만큼만 지어 여러 프레임에 나눈다. (한 걸음은 큐브의 면 하나, 유니티 반사 프로브의 Time Slicing)
//   나눠 짓는 동안에는 앞서 지은 반사를 그대로 쓰고, 처음 짓는 동안에는 확산 바탕빛으로 반사를 대신한다.
// - 실수 판(RGBA16F)에 그리지 못하는 기기는 SRGB8_ALPHA8 로 짓는다. (1 을 넘는 빛은 1 로 잘린다)
//==============================================================================
/**
 * @example <caption>절차 하늘의 환경광과 반사로 금속 공 그리기</caption>
 * import { ToonRenderer, LitMaterial, ProceduralSky, EnvironmentMap, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const environmentMap = EnvironmentMap.createFromSky(webGL2RenderingContext, new ProceduralSky());
 * const lightEnvironment = renderer.getLightSet().getLightEnvironment();
 * lightEnvironment.setEnvironmentMap(environmentMap);
 * lightEnvironment.setSkyVisible(true);
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 32, 20), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0.4, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 2, 0.1, 50));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { material: new LitMaterial({ metallicFactor: 1, roughnessFactor: 0.2 }) });
 * renderer.drawSky();
 * renderer.endFrame();
 * if (!environmentMap.isReady()) {
 * 	throw new Error("the environment should be built at the frame start");
 * }
 */
export class EnvironmentMap extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { string } */ #sourceKind; // 원본의 꼴. (EnvironmentSource)
	/** @private @type { WebGLTexture | null } */ #sourceTexture; // 정거 원통 그림이나 여섯 장의 큐브. (절차 하늘은 null)
	/** @private @type { number } */ #sourceSize; // 원본의 너비. (여섯 장이면 한 변)
	/** @private @type { number } */ #sourceLevelCount; // 원본의 밉 수.
	/** @private @type { ProceduralSky | null } */ #sky;
	/** @private @type { boolean } */ #isFloat; // 실수 판에 그릴 수 있는지.
	/** @private @type { CubeMapFilter } */ #cubeMapFilter;
	/** @private @type { number } */ #requestedResolution; // 정한 반사 큐브 한 변. (0 이면 품질 항목을 따른다)
	/** @private @type { number } */ #updateStepCount; // 프레임마다 지을 걸음 수. (0 이면 한 번에)
	/** @private @type { SphericalHarmonics | null } */ #sphericalHarmonics;
	/** @private @type { number } */ #harmonicsSkyVersion; // 환경광을 셈한 하늘의 판 번호.
	/** @private @type { object | null } */ #reflection; // 지금 쓰는 반사. ({ texture, resolution, levelCount, skyVersion })
	/** @private @type { object | null } */ #spareReflection; // 앞서 쓰던 반사. (다음에 지을 때 다시 쓴다)
	/** @private @type { object | null } */ #radiance; // 거를 큐브. ({ texture, resolution }, 절차 하늘만 다시 쓰려고 남긴다)
	/** @private @type { object | null } */ #buildState; // 짓는 중인 반사. ({ target, stepIndex, stepTotal, skyValues, filterSamples })
	/** @private @type { number } */ #version; // 환경광이나 반사가 바뀔 때마다 오르는 번호.
	/** @private @type { boolean } */ #isDestroyed;
	/** @private @type { boolean } */ #isFailureReported; // 프레임 시작의 짓기가 실패해 알렸는지. (다시 짓지 않는다)

	//==============================================================================
	// 생성. (createFromHdrImage, createFromImage, createFromCubeImages, createFromSky 가 부른다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { string } sourceKind - 원본의 꼴. (EnvironmentSource)
	 * @param { ProceduralSky | null } sky - 절차 하늘. (그림이면 null)
	 * @param { object } options - { resolution, updateStepCount }.
	 * @private
	 */
	constructor(webGL2RenderingContext, sourceKind, sky, options) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#sourceKind = sourceKind;
		this.#sourceTexture = null;
		this.#sourceSize = 0;
		this.#sourceLevelCount = 1;
		this.#sky = sky;
		const hasFloatExtension = webGL2RenderingContext.getExtension("EXT_color_buffer_float") !== null;
		this.#isFloat = hasFloatExtension || webGL2RenderingContext.getExtension("EXT_color_buffer_half_float") !== null;
		this.#cubeMapFilter = new CubeMapFilter(webGL2RenderingContext);
		this.#requestedResolution = options.resolution !== undefined && options.resolution > 0 ? readReflectionResolution(options.resolution) : 0;
		this.#updateStepCount = 0;
		this.#sphericalHarmonics = null;
		this.#harmonicsSkyVersion = -1;
		this.#reflection = null;
		this.#spareReflection = null;
		this.#radiance = null;
		this.#buildState = null;
		this.#version = 0;
		this.#isDestroyed = false;
		this.#isFailureReported = false;
		if (options.updateStepCount !== undefined) {
			this.setUpdateStepCount(options.updateStepCount);
		}
	}

	//==============================================================================
	// 래디언스 .hdr 그림으로 짓기.
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { HdrImage } hdrImage - 정거 원통 그림. (HdrImage.decode)
	 * @param { object } [options] - { resolution (반사 큐브 한 변, 기본은 품질 항목), updateStepCount (프레임마다 지을 걸음 수, 기본 0 은 한 번에) }
	 * @returns { EnvironmentMap } 환경맵. (다 쓰면 destroy)
	 * @example <caption>코드로 지은 HDR 하늘로 환경광 받기</caption>
	 * import { HdrImage, EnvironmentMap } from "./vanilla.js";
	 * const data = new Float32Array(16 * 8 * 4);
	 * for (let row = 0; row < 8; ++row) {
	 * 	for (let column = 0; column < 16; ++column) {
	 * 		data.set(row < 4 ? [2, 2.4, 3, 1] : [0.3, 0.2, 0.1, 1], (row * 16 + column) * 4);
	 * 	}
	 * }
	 * const environmentMap = EnvironmentMap.createFromHdrImage(document.createElement("canvas").getContext("webgl2"), new HdrImage(16, 8, data), { resolution: 32 });
	 * environmentMap.build();
	 * if (!(environmentMap.getSphericalHarmonics().readIrradiance([0, 1, 0])[2] > 2)) {
	 * 	throw new Error("the sky side should be bright");
	 * }
	 * environmentMap.destroy();
	 */
	static createFromHdrImage(webGL2RenderingContext, hdrImage, options = {}) {
		const environmentMap = new EnvironmentMap(webGL2RenderingContext, EnvironmentSource.equirectangular, null, options);
		const width = hdrImage.getWidth();
		const height = hdrImage.getHeight();
		environmentMap.#sphericalHarmonics = SphericalHarmonics.createFromEquirectangular(hdrImage.getData(), width, height);
		let data = hdrImage.getData();
		if (data.some((value) => value > HALF_FLOAT_MAXIMUM)) {
			data = data.map((value) => System.Math.min(value, HALF_FLOAT_MAXIMUM));
		}
		environmentMap.#uploadSourceTexture(webGL2RenderingContext.TEXTURE_2D, width, height, environmentMap.#isFloat, () => {
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA16F, width, height, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.FLOAT, data);
		});
		environmentMap.#version = 1;
		return environmentMap;
	}

	//==============================================================================
	// 보통 그림(LDR)의 정거 원통으로 짓기. (sRGB 색, 가장 밝은 빛이 1 이다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { TexImageSource | object } image - 다 불러온 그림이나 { width, height, data (RGBA 바이트) }.
	 * @param { object } [options] - { resolution, updateStepCount }. (createFromHdrImage 와 같다)
	 * @returns { EnvironmentMap } 환경맵. (다 쓰면 destroy)
	 */
	static createFromImage(webGL2RenderingContext, image, options = {}) {
		const environmentMap = new EnvironmentMap(webGL2RenderingContext, EnvironmentSource.equirectangular, null, options);
		environmentMap.#uploadSourceTexture(webGL2RenderingContext.TEXTURE_2D, image.width, image.height, true, () => {
			environmentMap.#uploadImage(webGL2RenderingContext.TEXTURE_2D, image);
		});
		return environmentMap;
	}

	//==============================================================================
	// 안에서 본 여섯 장으로 짓기. (보통의 스카이박스 그림, sRGB 색)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { Array<TexImageSource | object> } imageList - 오른쪽(+x), 왼쪽(-x), 위(+y), 아래(-y), 앞(-z), 뒤(+z) 그림. (같은 크기의 정사각형, 그림이나 { width, height, data })
	 * @param { object } [options] - { resolution, updateStepCount }. (createFromHdrImage 와 같다)
	 * @returns { EnvironmentMap } 환경맵. (다 쓰면 destroy, 장 수나 크기가 틀리면 던진다)
	 * @example <caption>면마다 한 색인 큐브로 짓기</caption>
	 * import { EnvironmentMap } from "./vanilla.js";
	 * const createFace = (color) => ({ width: 2, height: 2, data: new Uint8Array([...color, ...color, ...color, ...color]) });
	 * const faceList = [[255, 0, 0, 255], [0, 255, 0, 255], [255, 255, 255, 255], [0, 0, 0, 255], [0, 0, 255, 255], [255, 255, 0, 255]].map(createFace);
	 * const environmentMap = EnvironmentMap.createFromCubeImages(document.createElement("canvas").getContext("webgl2"), faceList, { resolution: 32 });
	 * environmentMap.build();
	 * if (!(environmentMap.getSphericalHarmonics().readIrradiance([1, 0, 0])[0] > environmentMap.getSphericalHarmonics().readIrradiance([1, 0, 0])[1])) {
	 * 	throw new Error("the right side should be red");
	 * }
	 */
	static createFromCubeImages(webGL2RenderingContext, imageList, options = {}) {
		const size = imageList.length === 6 ? imageList[0].width : 0;
		if (!(size > 0) || imageList.some((image) => image.width !== size || image.height !== size)) {
			throw new System.Error("EnvironmentMap: 큐브 그림은 같은 크기의 정사각형 여섯 장이어야 한다. (오른쪽, 왼쪽, 위, 아래, 앞, 뒤)");
		}
		const environmentMap = new EnvironmentMap(webGL2RenderingContext, EnvironmentSource.cube, null, options);
		environmentMap.#uploadSourceTexture(webGL2RenderingContext.TEXTURE_CUBE_MAP, size, size, true, () => {
			imageList.forEach((image, face) => {
				environmentMap.#uploadImage(webGL2RenderingContext.TEXTURE_CUBE_MAP_POSITIVE_X + face, image);
			});
		});
		return environmentMap;
	}

	//==============================================================================
	// 절차 하늘로 짓기. (하늘을 고치면 다음 프레임에 다시 지어진다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { ProceduralSky } sky - 절차 하늘.
	 * @param { object } [options] - { resolution, updateStepCount }. (createFromHdrImage 와 같다, 해가 움직이는 장면은 updateStepCount 로 여러 프레임에 나눈다)
	 * @returns { EnvironmentMap } 환경맵. (다 쓰면 destroy)
	 */
	static createFromSky(webGL2RenderingContext, sky, options = {}) {
		const environmentMap = new EnvironmentMap(webGL2RenderingContext, EnvironmentSource.sky, sky, options);
		environmentMap.#updateIrradiance();
		return environmentMap;
	}

	//==============================================================================
	// 지우기. (GPU 의 텍스처와 프로그램, 받던 장면 빛은 하늘과 땅 반구로 돌아간다)
	//==============================================================================
	destroy() {
		if (this.#isDestroyed) {
			return;
		}
		this.#isDestroyed = true;
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		for (const holder of [this.#reflection, this.#spareReflection, this.#radiance, this.#buildState !== null ? this.#buildState.target : null]) {
			if (holder !== null) {
				webGL2RenderingContext.deleteTexture(holder.texture);
			}
		}
		if (this.#sourceTexture !== null) {
			webGL2RenderingContext.deleteTexture(this.#sourceTexture);
		}
		this.#cubeMapFilter.destroy();
		this.#sourceTexture = null;
		this.#reflection = null;
		this.#spareReflection = null;
		this.#radiance = null;
		this.#buildState = null;
		this.#sphericalHarmonics = null;
		this.#version += 1;
		super.destroy();
	}

	//==============================================================================
	// 원본의 꼴 반환.
	//==============================================================================
	/**
	 * @returns { string } EnvironmentSource 의 값.
	 */
	getSourceKind() {
		return this.#sourceKind;
	}

	//==============================================================================
	// 원본 텍스처 반환. (배경을 또렷하게 그릴 때)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 정거 원통 그림이나 큐브. (절차 하늘이나 지운 뒤에는 null)
	 * @private
	 */
	getSourceTexture() {
		return this.#sourceTexture;
	}

	//==============================================================================
	// 절차 하늘 반환.
	//==============================================================================
	/**
	 * @returns { ProceduralSky | null } 절차 하늘. (그림으로 지었으면 null)
	 */
	getSky() {
		return this.#sky;
	}

	//==============================================================================
	// 확산 바탕빛 반환. (아직 셈하지 않았으면 null)
	//==============================================================================
	/**
	 * @returns { SphericalHarmonics | null } 환경의 빛. (돌림과 노출을 걸기 전)
	 */
	getSphericalHarmonics() {
		return this.#sphericalHarmonics;
	}

	//==============================================================================
	// 반사 큐브맵 반환. (아직 짓지 않았으면 null)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 거칠기마다 거른 큐브맵.
	 * @private
	 */
	getReflectionTexture() {
		return this.#reflection !== null ? this.#reflection.texture : null;
	}

	//==============================================================================
	// 반사 큐브맵의 밉 수 반환. (짓지 않았으면 1)
	//==============================================================================
	/**
	 * @returns { number } 밉 수.
	 * @private
	 */
	getReflectionLevelCount() {
		return this.#reflection !== null ? this.#reflection.levelCount : 1;
	}

	//==============================================================================
	// 지은 반사 큐브맵의 한 변 반환.
	//==============================================================================
	/**
	 * @returns { number } 한 변. (픽셀, 아직 짓지 않았으면 0)
	 */
	getReflectionResolution() {
		return this.#reflection !== null ? this.#reflection.resolution : 0;
	}

	//==============================================================================
	// 반사 큐브맵의 한 변 정하기. (0 이면 품질 항목 environmentReflectionResolution 을 따른다, 다음 프레임에 다시 짓는다)
	//==============================================================================
	/**
	 * @param { number } resolution - 한 변. (16 ~ 1024, 2 의 거듭제곱으로 내린다)
	 */
	setReflectionResolution(resolution) {
		this.#requestedResolution = resolution > 0 ? readReflectionResolution(resolution) : 0;
	}

	//==============================================================================
	// 프레임마다 지을 걸음 수 정하기. (0 이면 한 번에)
	// - 반사 하나를 짓는 걸음은 1 + 6 x 밉 수다. (한 변 128 이면 31 걸음)
	//==============================================================================
	/**
	 * @param { number } updateStepCount - 걸음 수.
	 */
	setUpdateStepCount(updateStepCount) {
		this.#updateStepCount = System.Math.max(0, System.Math.floor(updateStepCount));
	}

	//==============================================================================
	// 프레임마다 지을 걸음 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 걸음 수. (0 이면 한 번에)
	 */
	getUpdateStepCount() {
		return this.#updateStepCount;
	}

	//==============================================================================
	// 판 번호 반환. (환경광이나 반사가 바뀔 때마다 오른다)
	//==============================================================================
	/**
	 * @returns { number } 판 번호.
	 */
	getVersion() {
		return this.#version;
	}

	//==============================================================================
	// 환경광과 반사를 원본과 정한 크기대로 다 지었는지.
	//==============================================================================
	/**
	 * @returns { boolean } 더 지을 것이 없으면 true.
	 */
	isReady() {
		return !this.#isDestroyed && this.#sphericalHarmonics !== null && this.#buildState === null && !this.#isReflectionOutdated();
	}

	//==============================================================================
	// 지금 다 짓기. (불러오는 화면에서 미리, 렌더러에 맡기면 부르지 않아도 된다)
	//==============================================================================
	build() {
		this.update(System.Number.POSITIVE_INFINITY);
	}

	//==============================================================================
	// 몇 걸음 짓기.
	//==============================================================================
	/**
	 * @param { number } [stepCount] - 지을 걸음 수. (기본 1, 한 걸음은 큐브의 면 하나)
	 * @returns { boolean } 다 지었으면 true.
	 * @example <caption>불러오는 동안 프레임마다 네 걸음씩 짓기</caption>
	 * import { EnvironmentMap, ProceduralSky } from "./vanilla.js";
	 * const environmentMap = EnvironmentMap.createFromSky(document.createElement("canvas").getContext("webgl2"), new ProceduralSky(), { resolution: 32 });
	 * let frameCount = 0;
	 * while (!environmentMap.update(4)) {
	 * 	frameCount += 1;
	 * }
	 * if (frameCount !== 4 || environmentMap.getReflectionResolution() !== 32) {
	 * 	throw new Error("unexpected frame count " + frameCount);
	 * }
	 */
	update(stepCount = 1) {
		if (this.#isDestroyed) {
			return false;
		}
		this.#updateIrradiance();
		if (this.#buildState === null && !this.#isReflectionOutdated()) {
			return true;
		}
		this.#cubeMapFilter.beginPass();
		try {
			let remainingCount = stepCount;
			while (remainingCount > 0 && (this.#buildState !== null || this.#isReflectionOutdated())) {
				if (this.#buildState === null) {
					this.#startReflection();
				}
				this.#runReflectionStep();
				remainingCount -= 1;
			}
		}
		finally {
			this.#cubeMapFilter.endPass();
		}
		return this.isReady();
	}

	//==============================================================================
	// 프레임 시작의 짓기. (렌더러가 부른다, 하늘이 해를 따르면 해 방향을 먼저 건다)
	//==============================================================================
	/**
	 * @param { LightEnvironment } lightEnvironment - 이 환경맵을 받은 장면 빛.
	 * @private
	 */
	prepareFrame(lightEnvironment) {
		if (this.#isDestroyed || this.#isFailureReported) {
			return;
		}
		if (this.#sky !== null && this.#sky.isSunFollowing()) {
			// 하늘은 환경의 돌림만큼 돌아가므로 해 방향을 거꾸로 돌려 넘긴다. (보이는 해가 장면 빛의 해와 같은 자리에 온다)
			const sunDirection = lightEnvironment.getSunDirection();
			const rotation = lightEnvironment.getEnvironmentRotation();
			const cosine = System.Math.cos(rotation);
			const sine = System.Math.sin(rotation);
			this.#sky.applySunDirection([sunDirection[0] * cosine - sunDirection[2] * sine, sunDirection[1], sunDirection[0] * sine + sunDirection[2] * cosine]);
		}
		try {
			if (lightEnvironment.isReflectionEnabled() || lightEnvironment.getSkyBlur() > 0) {
				this.update(this.#updateStepCount > 0 ? this.#updateStepCount : System.Number.POSITIVE_INFINITY);
			}
			else {
				this.#updateIrradiance();
			}
		}
		catch (error) {
			// 컨텍스트를 잃은 탓이면 기억하지 않고 되살린 뒤 다시 짓는다.
			if (reportShaderBuildFailure(this.#webGL2RenderingContext, "EnvironmentMap", error)) {
				this.#isFailureReported = true;
				System.console.error("EnvironmentMap: 환경맵을 짓지 못했다.", error);
			}
		}
	}

	//==============================================================================
	// 지을 반사 큐브 한 변. (정한 값이나 품질 항목)
	//==============================================================================
	/**
	 * @returns { number } 한 변.
	 */
	#readTargetResolution() {
		if (this.#requestedResolution > 0) {
			return this.#requestedResolution;
		}
		const qualitySettings = readEngineQualitySettings();
		return qualitySettings !== null ? readReflectionResolution(qualitySettings.getValue(QualityItem.environmentReflectionResolution)) : DEFAULT_REFLECTION_RESOLUTION;
	}

	//==============================================================================
	// 반사를 다시 지어야 하는지. (아직 없거나, 크기가 다르거나, 하늘이 바뀌었거나)
	//==============================================================================
	/**
	 * @returns { boolean } 다시 지어야 하면 true.
	 */
	#isReflectionOutdated() {
		const reflection = this.#reflection;
		return reflection === null || reflection.resolution !== this.#readTargetResolution() || (this.#sky !== null && reflection.skyVersion !== this.#sky.getVersion());
	}

	//==============================================================================
	// 확산 바탕빛 셈하기. (이미 셈한 것과 원본이 같으면 아무것도 하지 않는다)
	//==============================================================================
	#updateIrradiance() {
		if (this.#sky !== null) {
			if (this.#harmonicsSkyVersion !== this.#sky.getVersion()) {
				this.#harmonicsSkyVersion = this.#sky.getVersion();
				this.#sphericalHarmonics = SphericalHarmonics.createFromFunction((direction) => this.#sky.readRadiance(direction));
				this.#version += 1;
			}
			return;
		}
		if (this.#sphericalHarmonics !== null) {
			return;
		}
		const cubeMapFilter = this.#cubeMapFilter;
		cubeMapFilter.beginPass();
		try {
			const texture = cubeMapFilter.createCubeTexture(IRRADIANCE_CUBE_SIZE, 1, this.#isFloat);
			this.#drawSource(texture, IRRADIANCE_CUBE_SIZE, null);
			this.#sphericalHarmonics = SphericalHarmonics.createFromCubeFaces(cubeMapFilter.readFaces(texture, IRRADIANCE_CUBE_SIZE, 0, this.#isFloat), IRRADIANCE_CUBE_SIZE);
			this.#webGL2RenderingContext.deleteTexture(texture);
			this.#version += 1;
		}
		finally {
			cubeMapFilter.endPass();
		}
	}

	//==============================================================================
	// 원본을 큐브의 밉 0 여섯 면에 그리기. (그림은 큐브보다 촘촘하면 그만큼 낮은 밉을 읽는다)
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture - 그릴 큐브.
	 * @param { number } size - 한 변.
	 * @param { Float32Array | null } skyValues - 절차 하늘의 값. (그림이면 null)
	 */
	#drawSource(texture, size, skyValues) {
		const isEquirectangular = this.#sourceKind === EnvironmentSource.equirectangular;
		const sourceLevel = System.Math.min(this.#sourceLevelCount - 1, System.Math.max(0, System.Math.log2(System.Math.max(1, this.#sourceSize) / (isEquirectangular ? 4 * size : size))));
		for (let face = 0; face < 6; ++face) {
			const target = { texture: texture, size: size, level: 0, face: face };
			if (this.#sourceKind === EnvironmentSource.sky) {
				this.#cubeMapFilter.drawSky(skyValues, target);
			}
			else if (isEquirectangular) {
				this.#cubeMapFilter.drawEquirectangular(this.#sourceTexture, sourceLevel, target);
			}
			else {
				this.#cubeMapFilter.drawCube(this.#sourceTexture, sourceLevel, true, target);
			}
		}
	}

	//==============================================================================
	// 반사 짓기 시작. (지을 큐브의 자리를 잡고, 하늘의 값은 지금 것으로 굳힌다)
	//==============================================================================
	#startReflection() {
		const resolution = this.#readTargetResolution();
		const levelCount = CubeMapFilter.readFilteredLevelCount(resolution);
		let target = this.#spareReflection;
		this.#spareReflection = null;
		if (target !== null && target.resolution !== resolution) {
			this.#webGL2RenderingContext.deleteTexture(target.texture);
			target = null;
		}
		if (target === null) {
			target = { texture: this.#cubeMapFilter.createCubeTexture(resolution, levelCount, this.#isFloat), resolution: resolution, levelCount: levelCount, skyVersion: 0 };
		}
		target.skyVersion = this.#sky !== null ? this.#sky.getVersion() : 0;
		this.#buildState = { target: target, stepIndex: 0, stepTotal: 1 + 6 * levelCount, skyValues: this.#sky !== null ? this.#sky.readUniformValues() : null, filterSamples: null };
	}

	//==============================================================================
	// 반사 짓기 한 걸음. (첫 걸음은 거를 큐브 짓기, 다음은 밉마다 면 하나씩, 끝나면 지금 것과 바꾼다)
	//==============================================================================
	#runReflectionStep() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const buildState = this.#buildState;
		const target = buildState.target;
		if (buildState.stepIndex === 0) {
			if (this.#radiance !== null && this.#radiance.resolution !== target.resolution) {
				webGL2RenderingContext.deleteTexture(this.#radiance.texture);
				this.#radiance = null;
			}
			if (this.#radiance === null) {
				this.#radiance = { texture: this.#cubeMapFilter.createCubeTexture(target.resolution, readFullLevelCount(target.resolution), this.#isFloat), resolution: target.resolution };
			}
			this.#drawSource(this.#radiance.texture, target.resolution, buildState.skyValues);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_CUBE_MAP, this.#radiance.texture);
			webGL2RenderingContext.generateMipmap(webGL2RenderingContext.TEXTURE_CUBE_MAP);
		}
		else {
			const faceIndex = buildState.stepIndex - 1;
			const level = System.Math.floor(faceIndex / 6);
			const face = faceIndex % 6;
			const faceTarget = { texture: target.texture, size: target.resolution, level: level, face: face };
			if (level === 0) {
				this.#cubeMapFilter.drawCube(this.#radiance.texture, 0, false, faceTarget);
			}
			else {
				if (face === 0 || buildState.filterSamples === null) {
					buildState.filterSamples = CubeMapFilter.createFilterSamples(CubeMapFilter.readLevelRoughness(level, target.levelCount), target.resolution);
				}
				this.#cubeMapFilter.drawFiltered(this.#radiance.texture, buildState.filterSamples, faceTarget);
			}
		}
		buildState.stepIndex += 1;
		if (buildState.stepIndex < buildState.stepTotal) {
			return;
		}
		this.#spareReflection = this.#reflection;
		this.#reflection = target;
		this.#buildState = null;
		this.#version += 1;
		if (this.#sky === null) {
			// 그림은 다시 지을 일이 드물다. (거를 큐브와 앞의 반사를 남기지 않는다)
			webGL2RenderingContext.deleteTexture(this.#radiance.texture);
			this.#radiance = null;
			if (this.#spareReflection !== null) {
				webGL2RenderingContext.deleteTexture(this.#spareReflection.texture);
				this.#spareReflection = null;
			}
		}
	}

	//==============================================================================
	// 원본 텍스처 올리기. (밉까지, 앞의 유닛 0 묶음과 픽셀 저장 상태를 돌린다)
	//==============================================================================
	/**
	 * @param { number } target - TEXTURE_2D 나 TEXTURE_CUBE_MAP.
	 * @param { number } width - 너비.
	 * @param { number } height - 높이.
	 * @param { boolean } isMipmapped - 밉을 지을 수 있는 꼴인지.
	 * @param { Function } uploadCallback - 묶은 텍스처에 화소를 올리는 콜백.
	 */
	#uploadSourceTexture(target, width, height, isMipmapped, uploadCallback) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const isPlane = target === webGL2RenderingContext.TEXTURE_2D;
		const activeTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.ACTIVE_TEXTURE);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		const previousTexture = webGL2RenderingContext.getParameter(isPlane ? webGL2RenderingContext.TEXTURE_BINDING_2D : webGL2RenderingContext.TEXTURE_BINDING_CUBE_MAP);
		const isPremultiplied = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
		const isFlipped = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, false);
		this.#sourceTexture = webGL2RenderingContext.createTexture();
		this.#sourceSize = width;
		this.#sourceLevelCount = isMipmapped ? readFullLevelCount(System.Math.max(width, height)) : 1;
		webGL2RenderingContext.bindTexture(target, this.#sourceTexture);
		uploadCallback();
		if (isMipmapped) {
			webGL2RenderingContext.generateMipmap(target);
		}
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MIN_FILTER, isMipmapped ? webGL2RenderingContext.LINEAR_MIPMAP_LINEAR : webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_S, isPlane ? webGL2RenderingContext.REPEAT : webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.bindTexture(target, previousTexture);
		webGL2RenderingContext.activeTexture(activeTexture);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, isPremultiplied);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, isFlipped);
	}

	//==============================================================================
	// 보통 그림 한 장 올리기. (sRGB 형식이라 읽을 때 GPU 가 선형으로 푼다)
	//==============================================================================
	/**
	 * @param { number } target - 올릴 자리. (TEXTURE_2D 나 큐브의 면)
	 * @param { TexImageSource | object } image - 그림이나 { width, height, data }.
	 */
	#uploadImage(target, image) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (System.ArrayBuffer.isView(image.data)) {
			webGL2RenderingContext.texImage2D(target, 0, webGL2RenderingContext.SRGB8_ALPHA8, image.width, image.height, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, new System.Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength));
			return;
		}
		webGL2RenderingContext.texImage2D(target, 0, webGL2RenderingContext.SRGB8_ALPHA8, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, image);
	}
}
