//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { SkinnedModelRenderer, SKINNED_RENDER_QUEUE_ALPHA_TEST, SKINNED_RENDER_QUEUE_OPAQUE, SKINNED_RENDER_QUEUE_TRANSPARENT } from "./skinnedmodelrenderer.js";
import { ShaderProgram } from "../core/graphic/shaderprogram.js";
import { QualityItem, readEngineQualitySettings } from "../core/qualitysettings.js";
import { ShaderPass } from "./shader.js";
import { SkinMaterial } from "./skinmaterial.js";
import { insertSkinShadingDefines, isSkinHairShading, isSkinOverlayShading, readSkinShadingDefineNameList, SKIN_SHADER, SKIN_SHADING_KEYWORD_DEFINE_TABLE, SKIN_SHADING_SKIN, SKIN_SHADOW_SAMPLE_COUNT } from "./skinshader.js";
export { SKIN_SHADING_SKIN, SKIN_SHADING_EYE, SKIN_SHADING_HAIR, SKIN_SHADING_OCCLUSION, SKIN_SHADING_FLUID, SKIN_SHADING_FACIALHAIR, SKIN_TEXTURE_UNIT_DETAILHEIGHT, SKIN_TEXTURE_UNIT_MICRO, SKIN_TEXTURE_UNIT_MASKATLAS, SKIN_TEXTURE_UNIT_LAYERNORMAL, SKIN_TEXTURE_UNIT_LAYERCOLOR, SKIN_TEXTURE_UNIT_AUXILIARY, WRINKLE_CHANNEL_COUNT } from "./skinshader.js"; // 부위와 텍스처 유닛의 이름. (옛 자리에서도 같은 값)


//==============================================================================
// 인체 피부 렌더러. (SkinnedModelRenderer 의 스키닝/모프 버텍스 경로 위에 피부 / 눈 / 머리카락 셰이딩 템플릿을 세운다)
// - 셈은 SkinMaterial 과 같은 셰이더 조각(skinshader.js)이다. 이 렌더러는 방향광 셋과 절차 스튜디오 반사를 넣어 스킨 모형 꼴 "vanilla/skin" 으로 그리는 겉이다.
//   장면의 다른 재질과 같은 빛, 그림자, 환경, 프로브, 안개, 후처리를 받으려면 SkinMaterial 을 DrawQueue3D.addSkinnedModel 로 그린다.
// - 부위마다 켠 셈만 든 프로그램으로 그린다. (처음 그릴 때 짓는다, prewarm 이 등록한 부위의 것까지 앞당긴다)
// - 피부, 눈, 머리카락의 값은 이 렌더러가 든 값이 모든 머티리얼에 걸린다. 머티리얼이 SkinMaterial 이면 부위와 값을 그 재질에서 읽는다. (머리카락 흔들림만 이 렌더러의 것)
// - 선형 HDR 로 조도 / 알베도 / 스펙큘러 / 노멀을 MRT 로 나눠 출력하고, 합성은 SubsurfaceScatteringEffect 이후 호출자가 한다.
// - 머티리얼마다 셰이딩 모드를 등록한다(setMaterialShading). 불투명 패스(draw)는 피부 / 눈 / 머리카락 컷아웃,
//   블렌드 패스(drawBlended)는 머리카락 프린지 / 차폐 / 유체를 그린다 (호출자가 블렌드 상태를 잡는다).
// - 환경 상태: 조명 3개(0번 = 키 라이트, 섀도우 수신) / 3색 반구 앰비언트 / 노멀, 디테일, 러프니스, 스펙큘러, 주름, 마이크로, 눈, 머리카락 파라미터.
// - 캐릭터 그림자 칸(setShadow, setReceivesCharacterShadow), 그림자 꿰뚫음(LitMaterial.setShadowExtinction), 재질의 스텐실과 깊이 비교와 깊이 쓰기와 그리기 차례 값은 SkinnedModelRenderer 와 같다.
//   그리기 차례 값은 패스 안의 차례다. (정하지 않은 것은 불투명 패스 2000, 컷아웃과 머리카락 2450, 블렌드 패스 3000)
//==============================================================================
/**
 * @example <caption>불투명 패스와 블렌드 패스를 MRT 렌더 타겟에 그리기</caption>
 * import { HumanSkinRenderer, SkinnedModel, RenderTarget, Camera3D, Matrix4, Vector3, SKIN_SHADING_SKIN } from "./build/vanilla.js";
 *
 * const width = 640;
 * const height = 360;
 * const canvas = document.createElement("canvas");
 * const webGL2RenderingContext = canvas.getContext("webgl2");
 * const humanSkinRenderer = new HumanSkinRenderer(webGL2RenderingContext);
 * humanSkinRenderer.setLight(0, 0.4, 0.7, 0.6, 1.0, 0.95, 0.9, 3.0);
 * humanSkinRenderer.setAmbientColors([0.3, 0.32, 0.38], [0.15, 0.14, 0.15], [0.05, 0.04, 0.04]);
 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", humanSkinRenderer);
 * const drawableList = skinnedModel.getDrawableList();
 * for (const drawable of drawableList) {
 * 	humanSkinRenderer.setMaterialShading(drawable.material, SKIN_SHADING_SKIN);
 * }
 * skinnedModel.update(0);
 *
 * const geometryRenderTarget = new RenderTarget(webGL2RenderingContext, width, height, true, { colorAttachmentCount: 4, useFloatColor: true, useDepthTexture: true });
 * geometryRenderTarget.bind();
 * webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
 * webGL2RenderingContext.clearColor(0, 0, 0, 0);
 * webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
 * const cameraX = 0;
 * const cameraY = 60;
 * const cameraZ = 200;
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 1, 1000);
 * camera.setAspectRatio(width / height);
 * const eyePosition = Vector3.create(cameraX, cameraY, cameraZ);
 * const targetPosition = Vector3.create(0, 40, 0);
 * camera.lookAt(eyePosition, targetPosition);
 * const viewProjectionMatrix = camera.getViewProjectionMatrix();
 * const viewProjectionElements = viewProjectionMatrix.getElements();
 * const modelMatrix = Matrix4.createIdentity();
 * const modelMatrixElements = modelMatrix.getElements();
 * humanSkinRenderer.draw(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ);
 *
 * webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
 * webGL2RenderingContext.blendFunc(webGL2RenderingContext.SRC_ALPHA, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA);
 * webGL2RenderingContext.depthMask(false);
 * humanSkinRenderer.drawBlended(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ);
 * webGL2RenderingContext.depthMask(true);
 * webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
 * const irradianceTexture = geometryRenderTarget.getColorTexture(0);
 * const albedoTexture = geometryRenderTarget.getColorTexture(1);
 * console.log(irradianceTexture !== null, albedoTexture !== null);
 * @exampleImage old-face.webp
 */
export class HumanSkinRenderer extends SkinnedModelRenderer {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { ShaderProgram } */ #cutoutDepthShaderProgram;
	/** @private @type { Map<Material, number> } */ #materialShadingModes;
	/** @private @type { number } */ #shadowSoftness;
	/** @private @type { number } */ #shadowSampleCount;
	/** @private @type { boolean } */ #isShadowSampleCountQualityFollowing; // 그림자 표본 수가 품질 항목 skinShadowSampleCount 를 따르는지. (처음 따름, setShadowSampleCount 를 부르면 끈다)
	/** @private @type { number } */ #appliedQualityChangeSerial; // 마지막으로 건 품질 설정 바뀜 차례 번호. (-1 이면 다음 그리기에서 다시 건다)
	/** @private @type { number[] } */ #hairSway;
	/** @private @type { boolean } */ #useHairFringe;
	/** @private @type { Float32Array } */ #lightDirections;
	/** @private @type { Float32Array } */ #lightColors;
	/** @private @type { number[] } */ #ambientSkyColor;
	/** @private @type { number[] } */ #ambientHorizonColor;
	/** @private @type { number[] } */ #ambientGroundColor;
	/** @private @type { SkinMaterial } */ #skinMaterial; // 피부, 눈, 머리카락의 값. (SkinMaterial 이 아닌 머티리얼을 그릴 때 읽는다)
	/** @private @type { SkinMaterial | null } */ #appliedSkinMaterial = null; // 지금 프로그램에 값을 넣은 재질. (그리는 동안만)
	/** @private @type { boolean } */ #isBlendedPass = false; // 섞는 패스를 그리는 중인지.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		super(webGL2RenderingContext, null, null, SKIN_SHADER);

		const cutoutDepthSources = SKIN_SHADER.readProgramSources({ pass: ShaderPass.shadowCaster, isAlphaTested: true });
		this.#cutoutDepthShaderProgram = new ShaderProgram(webGL2RenderingContext, cutoutDepthSources.vertexShader, cutoutDepthSources.fragmentShader);
		this.#materialShadingModes = new System.Map();
		this.#shadowSoftness = 2.5;
		this.#shadowSampleCount = 12;
		this.#isShadowSampleCountQualityFollowing = true;
		this.#appliedQualityChangeSerial = -1;
		this.#hairSway = [0, 0, 1.5];
		this.#useHairFringe = true;
		this.#lightDirections = new System.Float32Array(9);
		this.#lightColors = new System.Float32Array(9);
		this.#ambientSkyColor = [0.34, 0.36, 0.42];
		this.#ambientHorizonColor = [0.16, 0.15, 0.16];
		this.#ambientGroundColor = [0.05, 0.04, 0.045];
		this.#skinMaterial = new SkinMaterial();

		// 기본 3점 조명. (키: 좌상 전방 난색 / 필: 우측 한색 약광 / 림: 우후방 상단 백색)
		this.setLight(0, 0.45, 0.6, 0.65, 1.0, 0.93, 0.85, 3.2);
		this.setLight(1, -0.7, 0.15, 0.6, 0.55, 0.65, 0.85, 0.8);
		this.setLight(2, 0.5, 0.4, -0.75, 0.9, 0.95, 1.0, 2.2);
	}

	//==============================================================================
	// 불투명 패스 출력. (피부 / 눈 / 머리카락 컷아웃, 깊이 쓰기)
	//==============================================================================
	/**
	 * @override
	 * @param { SkinnedModel } skinnedModel 그릴 모델. (update 로 포즈를 셈한 뒤)
	 * @param { Float32Array } viewProjectionElements 보기와 투영을 곱한 행렬 원소. (열 우선 4x4)
	 * @param { Float32Array } modelMatrixElements 모델 월드 행렬 원소. (열 우선 4x4)
	 * @param { number } cameraX 카메라 월드 X.
	 * @param { number } cameraY 카메라 월드 Y.
	 * @param { number } cameraZ 카메라 월드 Z.
	 * @param { Array<number> | null } [worldOffset] 모델 행렬 앞에 거는 64 비트 월드 옮김. ([x, y, z], 기본 null 이면 없음, SkinnedModelRenderer 머리말의 카메라 상대 렌더링)
	 */
	draw(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ, worldOffset = null) {
		this.drawPass(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ, 0, worldOffset);
	}

	//==============================================================================
	// 블렌드 패스 출력. (머리카락 프린지 / 차폐 / 유체, 호출자가 블렌드 켜고 깊이 쓰기를 끈 뒤 호출)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel 그릴 모델. (update 로 포즈를 셈한 뒤)
	 * @param { Float32Array } viewProjectionElements 보기와 투영을 곱한 행렬 원소. (열 우선 4x4)
	 * @param { Float32Array } modelMatrixElements 모델 월드 행렬 원소. (열 우선 4x4)
	 * @param { number } cameraX 카메라 월드 X.
	 * @param { number } cameraY 카메라 월드 Y.
	 * @param { number } cameraZ 카메라 월드 Z.
	 * @param { Array<number> | null } [worldOffset] 모델 행렬 앞에 거는 64 비트 월드 옮김. ([x, y, z], 기본 null 이면 없음, SkinnedModelRenderer 머리말의 카메라 상대 렌더링)
	 */
	drawBlended(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ, worldOffset = null) {
		this.drawPass(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ, 1, worldOffset);
	}

	//==============================================================================
	// 패스 출력. (공통 유니폼 → 드로어블 순회, 패스에 맞는 셰이딩 모드만)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel 그릴 모델. (update 로 포즈를 셈한 뒤)
	 * @param { Float32Array } viewProjectionElements 보기와 투영을 곱한 행렬 원소. (열 우선 4x4)
	 * @param { Float32Array } modelMatrixElements 모델 월드 행렬 원소. (열 우선 4x4)
	 * @param { number } cameraX 카메라 월드 X.
	 * @param { number } cameraY 카메라 월드 Y.
	 * @param { number } cameraZ 카메라 월드 Z.
	 * @param { number } passMode 0 = 불투명, 1 = 블렌드.
	 * @param { Array<number> | null } [worldOffset] 모델 행렬 앞에 거는 64 비트 월드 옮김. ([x, y, z], 기본 null 이면 없음, SkinnedModelRenderer 머리말의 카메라 상대 렌더링)
	 */
	drawPass(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ, passMode, worldOffset = null) {
		this.followQualitySettings();
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const shiftedModelElements = this.readShiftedModelElements(modelMatrixElements, worldOffset);
		const renderOrigin = this.getRenderOrigin();
		const drawableList = skinnedModel.getDrawableList().filter((drawable) => {
			const shadingMode = this.getMaterialShadingMode(drawable.material);
			if (isSkinOverlayShading(shadingMode)) {
				return passMode === 1;
			}
			return passMode === 0 || (isSkinHairShading(shadingMode) && this.#useHairFringe);
		});
		this.#isBlendedPass = passMode === 1;
		this.drawDrawables(skinnedModel, drawableList, (drawable) => {
			if (passMode === 1) {
				return SKINNED_RENDER_QUEUE_TRANSPARENT;
			}
			return drawable.material.getUseAlphaCutout() || isSkinHairShading(this.getMaterialShadingMode(drawable.material)) ? SKINNED_RENDER_QUEUE_ALPHA_TEST : SKINNED_RENDER_QUEUE_OPAQUE;
		}, (shaderProgram) => {
			webGL2RenderingContext.uniformMatrix4fv(shaderProgram.getUniformLocation("viewProjectionMatrix"), false, viewProjectionElements);
			webGL2RenderingContext.uniformMatrix4fv(shaderProgram.getUniformLocation("modelMatrix"), false, shiftedModelElements);
			webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("cameraPosition"), cameraX - renderOrigin[0], cameraY - renderOrigin[1], cameraZ - renderOrigin[2]);
			this.applyEnvironmentUniforms(shaderProgram);
			this.#appliedSkinMaterial = this.#skinMaterial;
			webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("hairSway"), this.#hairSway[0], this.#hairSway[1], this.#hairSway[2], 0);
		}, (shaderProgram, drawable) => {
			const skinMaterial = drawable.material instanceof SkinMaterial ? drawable.material : this.#skinMaterial;
			if (skinMaterial !== this.#appliedSkinMaterial) {
				skinMaterial.uploadSkinUniforms(webGL2RenderingContext, shaderProgram);
				this.#appliedSkinMaterial = skinMaterial;
			}
		});
		this.#appliedSkinMaterial = null;
	}

	//==============================================================================
	// 드로어블의 재질이 고르는 프로그램 변형 이름. (부위와 섞는 패스의 옅은 가장자리)
	//==============================================================================
	/**
	 * @override
	 * @param { LitMaterial } material - 드로어블의 재질.
	 * @returns { string } 정의 이름을 쉼표로 이은 글. (피부면 빈 글)
	 * @private
	 */
	readMaterialVariantName(material) {
		return readSkinShadingDefineNameList(this.getMaterialShadingMode(material), this.#isBlendedPass).join(",");
	}

	//==============================================================================
	// 미리 지을 재질 변형 이름. (등록한 부위의 불투명 패스와 섞는 패스)
	//==============================================================================
	/**
	 * @override
	 * @returns { Array<string> } 변형 이름. (피부의 빈 글부터)
	 * @private
	 */
	readPrewarmMaterialVariantNames() {
		const variantNameSet = new System.Set([""]);
		for (const shadingMode of this.#materialShadingModes.values()) {
			variantNameSet.add(readSkinShadingDefineNameList(shadingMode, false).join(","));
			if (this.#useHairFringe) {
				variantNameSet.add(readSkinShadingDefineNameList(shadingMode, true).join(","));
			}
		}
		return [...variantNameSet];
	}

	//==============================================================================
	// 변형의 정점 셰이더. (머리카락은 흔들림을 넣는다)
	//==============================================================================
	/**
	 * @override
	 * @param { string } vertexShaderSource - 본 패스 정점 셰이더.
	 * @param { string } variantName - 변형 이름.
	 * @returns { string } 변형의 정점 셰이더.
	 * @private
	 */
	readVariantVertexShaderSource(vertexShaderSource, variantName) {
		const hairDefineName = SKIN_SHADING_KEYWORD_DEFINE_TABLE.skinHair;
		return variantName.split(",").includes(hairDefineName) ? insertSkinShadingDefines(vertexShaderSource, [hairDefineName]) : vertexShaderSource;
	}

	//==============================================================================
	// 깊이 패스 출력. (섀도우 맵 캐스팅, 컷아웃 / 머리카락 머티리얼은 커버리지 텍스처로 투명 영역 제거, 차폐 / 유체는 제외)
	//==============================================================================
	/**
	 * @override
	 * @param { SkinnedModel } skinnedModel 그림자를 드리울 모델.
	 * @param { Float32Array } lightViewProjectionElements 광원 뷰 투영 행렬 원소. (열 우선 4x4)
	 * @param { Float32Array } modelMatrixElements 모델 월드 행렬 원소. (열 우선 4x4)
	 * @param { Array<number> | null } [worldOffset] 모델 행렬 앞에 거는 64 비트 월드 옮김. ([x, y, z], 기본 null 이면 없음, SkinnedModelRenderer 머리말의 카메라 상대 렌더링)
	 */
	drawDepth(skinnedModel, lightViewProjectionElements, modelMatrixElements, worldOffset = null) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const shiftedModelElements = this.readShiftedModelElements(modelMatrixElements, worldOffset);
		const skinList = skinnedModel.getSkinList();
		const drawableList = skinnedModel.getDrawableList();
		const depthShaderProgram = this.getDepthShaderProgram();
		const cutoutDepthShaderProgram = this.getCutoutDepthShaderProgram();
		for (const shaderProgram of [depthShaderProgram, cutoutDepthShaderProgram]) {
			const useCutout = shaderProgram === cutoutDepthShaderProgram;
			shaderProgram.useProgram();
			const lightViewProjectionLocation = shaderProgram.getUniformLocation("lightViewProjectionMatrix");
			webGL2RenderingContext.uniformMatrix4fv(lightViewProjectionLocation, false, lightViewProjectionElements);
			const modelMatrixLocation = shaderProgram.getUniformLocation("modelMatrix");
			webGL2RenderingContext.uniformMatrix4fv(modelMatrixLocation, false, shiftedModelElements);
			const coverageTextureLocation = shaderProgram.getUniformLocation("coverageTexture");
			for (const drawable of drawableList) {
				const shadingMode = this.getMaterialShadingMode(drawable.material);
				if (isSkinOverlayShading(shadingMode)) {
					continue;
				}
				const material = drawable.material;
				const useAlphaCutout = material.getUseAlphaCutout();
				const isHairMaterial = isSkinHairShading(shadingMode);
				const needsCutout = isHairMaterial || useAlphaCutout;
				if (needsCutout !== useCutout) {
					continue;
				}
				const skin = skinList[drawable.skinIndex];
				this.uploadJointMatrices(skin.jointMatrixArray);
				this.applyMorphUniforms(shaderProgram, drawable);
				if (useCutout) {
					// 커버리지 텍스처. (머리카락은 기본 색 알파, 그 외는 오파시티 텍스처)
					const textureBindings = material.getTextureBindings();
					const coverageName = isHairMaterial ? "baseColorTexture" : "opacityTexture";
					for (const binding of textureBindings) {
						if (binding[0] === coverageName) {
							webGL2RenderingContext.uniform1i(coverageTextureLocation, 0);
							webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
							webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, binding[2]);
						}
					}
				}
				webGL2RenderingContext.bindVertexArray(drawable.vertexArray);
				if (drawable.isIndexed) {
					webGL2RenderingContext.drawElements(webGL2RenderingContext.TRIANGLES, drawable.indexCount, drawable.indexComponentType, drawable.indexByteOffset);
				}
				else {
					webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, drawable.vertexCount);
				}
			}
		}
		webGL2RenderingContext.bindVertexArray(null);
	}

	//==============================================================================
	// 환경 유니폼 적용. (조명 / 앰비언트 / 피부 / 주름 / 마이크로 / 눈 / 머리카락 파라미터)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram 유니폼을 넣을 셰이더 프로그램. (use 한 뒤)
	 */
	applyEnvironmentUniforms(shaderProgram) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const lightDirectionsLocation = shaderProgram.getUniformLocation("lightDirections[0]");
		webGL2RenderingContext.uniform3fv(lightDirectionsLocation, this.#lightDirections);
		const lightColorsLocation = shaderProgram.getUniformLocation("lightColors[0]");
		webGL2RenderingContext.uniform3fv(lightColorsLocation, this.#lightColors);
		const ambientSkyColorLocation = shaderProgram.getUniformLocation("ambientSkyColor");
		webGL2RenderingContext.uniform3f(ambientSkyColorLocation, this.#ambientSkyColor[0], this.#ambientSkyColor[1], this.#ambientSkyColor[2]);
		const ambientHorizonColorLocation = shaderProgram.getUniformLocation("ambientHorizonColor");
		webGL2RenderingContext.uniform3f(ambientHorizonColorLocation, this.#ambientHorizonColor[0], this.#ambientHorizonColor[1], this.#ambientHorizonColor[2]);
		const ambientGroundColorLocation = shaderProgram.getUniformLocation("ambientGroundColor");
		webGL2RenderingContext.uniform3f(ambientGroundColorLocation, this.#ambientGroundColor[0], this.#ambientGroundColor[1], this.#ambientGroundColor[2]);
		this.#skinMaterial.uploadSkinUniforms(webGL2RenderingContext, shaderProgram);
	}

	//==============================================================================
	// 섀도우 유니폼 적용. (applyShadowMapUniforms 와 같다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram 유니폼을 넣을 셰이더 프로그램. (use 한 뒤)
	 */
	applyShadowUniforms(shaderProgram) {
		this.applyShadowMapUniforms(shaderProgram);
	}

	//==============================================================================
	// 해 그림자 받기의 유니폼 적용. (포아송 반경과 표본 수를 더 넣는다)
	//==============================================================================
	/**
	 * @override
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 본 패스 프로그램.
	 * @private
	 */
	applyShadowMapUniforms(shaderProgram) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("shadowSoftness"), this.#shadowSoftness);
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("shadowSampleCount"), this.#shadowSampleCount);
		super.applyShadowMapUniforms(shaderProgram);
	}

	//==============================================================================
	// 섀도우 맵 설정. (본 패스에서 그림자 수신, SkinnedModelRenderer.setShadowMap 과 같다, ShadowMap 객체로는 setShadow)
	//==============================================================================
	/**
	 * @override
	 * @param { WebGLTexture | null } shadowMapTexture 섀도우 맵 깊이 텍스처. (비교 샘플링, null 이면 그림자를 받지 않는다)
	 * @param { Float32Array | null } lightViewProjectionElements 광원 뷰 투영 행렬 원소. (null 이면 그림자를 받지 않는다)
	 * @param { number } texelSize 섀도우 맵 한 텍셀의 텍스처 좌표 크기. (1 / 해상도, 표본 간격)
	 * @param { number } [lightAngularRadius] PCSS 빛 각반지름. (라디안, SkinnedModelRenderer.setShadowMap)
	 */
	setShadowMap(shadowMapTexture, lightViewProjectionElements, texelSize, lightAngularRadius = undefined) {
		super.setShadowMap(shadowMapTexture, lightViewProjectionElements, texelSize, lightAngularRadius);
	}

	//==============================================================================
	// 그림자 강도 설정. (0 = 수신 안 함)
	//==============================================================================
	/**
	 * @override
	 * @param { number } shadowStrength 그림자 강도. (0 ~ 1, 기본 0)
	 */
	setShadowStrength(shadowStrength) {
		super.setShadowStrength(shadowStrength);
	}

	//==============================================================================
	// 그림자 부드러움 설정. (포아송 반경, 섀도우 텍셀 단위)
	//==============================================================================
	/**
	 * @param { number } shadowSoftness 포아송 표본 반경. (섀도우 텍셀 단위, 기본 2.5)
	 */
	setShadowSoftness(shadowSoftness) {
		this.#shadowSoftness = shadowSoftness;
	}

	//==============================================================================
	// 그림자 표본 수 설정. (1 ~ 24, 많을수록 부드럽고 느리다)
	// - 부르면 품질 항목 skinShadowSampleCount 를 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { number } shadowSampleCount 표본 수. (소수는 버리고 1 ~ 24 로 자른다, 기본 12)
	 */
	setShadowSampleCount(shadowSampleCount) {
		this.#isShadowSampleCountQualityFollowing = false;
		this.#applyShadowSampleCount(shadowSampleCount);
	}

	//==============================================================================
	// 그림자 표본 수 걸기. (따름을 건드리지 않는다, setShadowSampleCount 와 품질 따름이 같이 쓴다)
	//==============================================================================
	/**
	 * @param { number } shadowSampleCount 표본 수.
	 */
	#applyShadowSampleCount(shadowSampleCount) {
		this.#shadowSampleCount = System.Math.max(1, System.Math.min(SKIN_SHADOW_SAMPLE_COUNT, System.Math.floor(shadowSampleCount)));
	}

	//==============================================================================
	// 그림자 표본 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 표본 수. (1 ~ 24)
	 */
	getShadowSampleCount() {
		return this.#shadowSampleCount;
	}

	//==============================================================================
	// 품질 항목을 따를지 설정. (유니티 카메라의 'Use settings from Render Pipeline Asset' 꼴)
	// - 사람 피부 렌더러가 따르는 항목은 skinShadowSampleCount 와 기반 렌더러의 shadowEnabled, shadowFilter, shadowPenetration 이다. 다른 항목은 무시한다.
	// - true 면 다음 프레임 입구에서 품질 설정의 지금 값을 다시 건다. false 면 지금 값을 그대로 둔다. 엔진이 없으면 따르지 않고 지금 값을 쓴다.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목. (QualityItem.skinShadowSampleCount)
	 * @param { boolean } isFollowing - 따를지.
	 * @example <caption>그림자 표본 수를 품질 단계에 다시 맡기기</caption>
	 * import { HumanSkinRenderer, QualityItem } from "./vanilla.js";
	 * const canvas = document.createElement("canvas");
	 * const renderer = new HumanSkinRenderer(canvas.getContext("webgl2"));
	 * renderer.setShadowSampleCount(4);
	 * renderer.setQualityFollowing(QualityItem.skinShadowSampleCount, true);
	 * const isFollowing = renderer.isQualityFollowing(QualityItem.skinShadowSampleCount);
	 */
	setQualityFollowing(item, isFollowing) {
		if (item !== QualityItem.skinShadowSampleCount) {
			super.setQualityFollowing(item, isFollowing);
			return;
		}
		this.#isShadowSampleCountQualityFollowing = isFollowing === true;
		if (this.#isShadowSampleCountQualityFollowing) {
			this.#appliedQualityChangeSerial = -1;
		}
	}

	//==============================================================================
	// 품질 항목을 따르는지 반환.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목.
	 * @returns { boolean } 따르면 true. (사람 피부 렌더러와 기반 렌더러가 따르지 않는 항목이면 false)
	 */
	isQualityFollowing(item) {
		if (item !== QualityItem.skinShadowSampleCount) {
			return super.isQualityFollowing(item);
		}
		return this.#isShadowSampleCountQualityFollowing;
	}

	//==============================================================================
	// 품질 설정 따르기. (프레임 입구에서 부른다, 엔진이 있고 바뀜 차례 번호가 달라졌을 때만 건다)
	//==============================================================================
	/**
	 * @private
	 */
	followQualitySettings() {
		super.followQualitySettings();
		if (!this.#isShadowSampleCountQualityFollowing) {
			return;
		}
		const qualitySettings = readEngineQualitySettings();
		if (qualitySettings === null) {
			return;
		}
		const changeSerial = qualitySettings.getChangeSerial();
		if (changeSerial === this.#appliedQualityChangeSerial) {
			return;
		}
		this.#appliedQualityChangeSerial = changeSerial;
		this.#applyShadowSampleCount(qualitySettings.getValue(QualityItem.skinShadowSampleCount));
	}

	//==============================================================================
	// 머리카락 흔들림 설정. (진폭 m / 시간 초 / 주파수, 진폭 0 이면 없음)
	//==============================================================================
	/**
	 * @param { number } amplitude 흔들림 진폭. (미터, 가닥 끝일수록 크고 0 이면 없음, 기본 0)
	 * @param { number } time 흐른 시간. (초, 매 프레임 넣는다)
	 * @param { number } frequency 흔들림 주파수. (시간에 곱하는 배율, 기본 1.5)
	 */
	setHairSway(amplitude, time, frequency) {
		this.#hairSway = [amplitude, time, frequency];
	}

	//==============================================================================
	// 머리카락 프린지 블렌드 사용 설정. (false 면 컷아웃만, 성능 위주)
	//==============================================================================
	/**
	 * @param { boolean } useHairFringe 참이면 블렌드 패스에서 머리카락을 한 번 더 그린다. (기본 true)
	 */
	setHairFringe(useHairFringe) {
		this.#useHairFringe = useHairFringe;
	}

	//==============================================================================
	// 머티리얼 셰이딩 모드 등록. (등록하지 않은 머티리얼은 피부)
	//==============================================================================
	/**
	 * @param { Material } material 셰이딩 모드를 정할 머티리얼.
	 * @param { number } shadingMode 셰이딩 모드. (SKIN_SHADING_SKIN, EYE, HAIR, OCCLUSION, FLUID, FACIALHAIR)
	 */
	setMaterialShading(material, shadingMode) {
		this.#materialShadingModes.set(material, shadingMode);
	}

	//==============================================================================
	// 머티리얼 셰이딩 모드 반환.
	//==============================================================================
	/**
	 * @param { Material } material 머티리얼.
	 * @returns { number } 등록한 셰이딩 모드. (등록하지 않았으면 SkinMaterial 은 그 재질의 부위, 그 밖은 SKIN_SHADING_SKIN)
	 */
	getMaterialShadingMode(material) {
		const shadingMode = this.#materialShadingModes.get(material);
		if (shadingMode !== undefined) {
			return shadingMode;
		}
		return material instanceof SkinMaterial ? material.getShading() : SKIN_SHADING_SKIN;
	}

	//==============================================================================
	// 조명 설정. (0 = 키 라이트: 섀도우 맵 수신 / 1 = 필 / 2 = 림, 방향은 표면에서 빛을 향하는 벡터)
	//==============================================================================
	/**
	 * @param { number } lightIndex 조명 번호. (0 키, 1 필, 2 림)
	 * @param { number } directionX 표면에서 빛을 향하는 방향 X. (정규화해 담는다)
	 * @param { number } directionY 표면에서 빛을 향하는 방향 Y.
	 * @param { number } directionZ 표면에서 빛을 향하는 방향 Z.
	 * @param { number } red 빛 빨강. (선형)
	 * @param { number } green 빛 초록. (선형)
	 * @param { number } blue 빛 파랑. (선형)
	 * @param { number } intensity 세기. (색에 곱한다)
	 */
	setLight(lightIndex, directionX, directionY, directionZ, red, green, blue, intensity) {
		const directionLength = System.Math.sqrt(directionX * directionX + directionY * directionY + directionZ * directionZ);
		const safeLength = directionLength > 0 ? directionLength : 1;
		this.#lightDirections[lightIndex * 3] = directionX / safeLength;
		this.#lightDirections[lightIndex * 3 + 1] = directionY / safeLength;
		this.#lightDirections[lightIndex * 3 + 2] = directionZ / safeLength;
		this.#lightColors[lightIndex * 3] = red * intensity;
		this.#lightColors[lightIndex * 3 + 1] = green * intensity;
		this.#lightColors[lightIndex * 3 + 2] = blue * intensity;
	}

	//==============================================================================
	// 앰비언트 3색 설정. (하늘 / 지평 / 바닥, 선형 색)
	//==============================================================================
	/**
	 * @param { number[] } skyColor 위쪽 하늘 색. ([r, g, b], 선형, 기본 [0.34, 0.36, 0.42])
	 * @param { number[] } horizonColor 지평 색. ([r, g, b], 선형, 기본 [0.16, 0.15, 0.16])
	 * @param { number[] } groundColor 아래쪽 바닥 색. ([r, g, b], 선형, 기본 [0.05, 0.04, 0.045])
	 */
	setAmbientColors(skyColor, horizonColor, groundColor) {
		this.#ambientSkyColor = skyColor.slice(0, 3);
		this.#ambientHorizonColor = horizonColor.slice(0, 3);
		this.#ambientGroundColor = groundColor.slice(0, 3);
	}

	//==============================================================================
	// 노멀 맵 강도 설정. (1 = 원본, 크면 주름이 깊어진다)
	//==============================================================================
	/**
	 * @param { number } normalStrength 노멀 맵 xy 배율. (기본 1)
	 */
	setNormalStrength(normalStrength) {
		this.#skinMaterial.setNormalScale(normalStrength);
	}

	//==============================================================================
	// 높이 디테일 강도 설정. (0 = 디테일 노멀 없음)
	//==============================================================================
	/**
	 * @param { number } detailStrength 높이 미분 디테일 배율. (기본 6)
	 */
	setDetailStrength(detailStrength) {
		const detail = this.#skinMaterial.getDetail();
		this.#skinMaterial.setDetail(detailStrength, detail.detailTexelSize, detail.cavityStrength);
	}

	//==============================================================================
	// 높이 디테일 텍셀 크기 설정. (1 / 높이 맵 해상도)
	//==============================================================================
	/**
	 * @param { number } detailTexelSize 높이 맵 한 텍셀의 UV 크기. (기본 1 / 4096)
	 */
	setDetailTexelSize(detailTexelSize) {
		const detail = this.#skinMaterial.getDetail();
		this.#skinMaterial.setDetail(detail.detailStrength, detailTexelSize, detail.cavityStrength);
	}

	//==============================================================================
	// 캐비티 강도 설정. (0 = 차폐 없음)
	//==============================================================================
	/**
	 * @param { number } cavityStrength 캐비티 배율. (높이와 저역 높이의 차에 곱한다, 기본 6)
	 */
	setCavityStrength(cavityStrength) {
		const detail = this.#skinMaterial.getDetail();
		this.#skinMaterial.setDetail(detail.detailStrength, detail.detailTexelSize, cavityStrength);
	}

	//==============================================================================
	// 러프니스 범위 설정. (스펙큘러 맵 1 → 최소, 0 → 최대)
	//==============================================================================
	/**
	 * @param { number } minimumRoughness 스펙큘러 맵이 1 인 곳의 러프니스. (기본 0.32)
	 * @param { number } maximumRoughness 스펙큘러 맵이 0 인 곳의 러프니스. (기본 0.62)
	 */
	setRoughnessRange(minimumRoughness, maximumRoughness) {
		this.#skinMaterial.setRoughnessRange(minimumRoughness, maximumRoughness);
	}

	//==============================================================================
	// 스펙큘러 강도 설정. (피부 F0 배율)
	//==============================================================================
	/**
	 * @param { number } specularStrength 피부 F0 배율. (기본 1)
	 */
	setSpecularStrength(specularStrength) {
		this.#skinMaterial.setSpecularStrength(specularStrength);
	}

	//==============================================================================
	// 잔털 산란 강도 설정.
	//==============================================================================
	/**
	 * @param { number } sheenStrength 잔털 산란 세기. (기본 0.35)
	 */
	setSheenStrength(sheenStrength) {
		this.#skinMaterial.setSheenStrength(sheenStrength);
	}

	//==============================================================================
	// SSS 마스크 강도 설정. (조도 출력 알파, 0 이면 화면 공간 산란에서 제외)
	//==============================================================================
	/**
	 * @param { number } subsurfaceAmount 산란 마스크 세기. (머티리얼의 서브서피스 팩터와 곱해 조도 출력 알파가 된다, 기본 1)
	 */
	setSubsurfaceAmount(subsurfaceAmount) {
		this.#skinMaterial.setSubsurfaceAmount(subsurfaceAmount);
	}

	//==============================================================================
	// 마이크로 노멀 설정. (타일링 횟수 / 강도, 0 이면 사용 안 함)
	//==============================================================================
	/**
	 * @param { number } microTiling 마이크로 텍스처 타일링 횟수. (UV 에 곱한다, 기본 0)
	 * @param { number } microStrength 마이크로 노멀과 캐비티 세기. (기본 0, 0 이면 쓰지 않는다)
	 */
	setMicroDetail(microTiling, microStrength) {
		this.#skinMaterial.setMicroDetail(microTiling, microStrength);
	}

	//==============================================================================
	// 주름 맵 사용 설정. (마스크 아틀라스 / 주름 노멀 / 색 아틀라스가 머티리얼에 붙어 있어야 한다)
	//==============================================================================
	/**
	 * @param { boolean } useWrinkleMaps 참이면 주름 맵을 쓴다. (기본 false)
	 * @param { number } normalStrength 주름 노멀 배율. (기본 1)
	 * @param { number } colorStrength 주름 색 배율. (기본 1)
	 */
	setWrinkleMaps(useWrinkleMaps, normalStrength, colorStrength) {
		this.#skinMaterial.setWrinkleMaps(Boolean(useWrinkleMaps), normalStrength, colorStrength);
	}

	//==============================================================================
	// 주름 채널 가중치 설정. (채널 = 마스크 아틀라스 타일 x 4 + RGBA 순서, 값 = 주름 맵 1 / 2 / 3 기여)
	//==============================================================================
	/**
	 * @param { number } channelIndex 채널 번호. (0 ~ 63, 타일 x 4 + RGBA 차례)
	 * @param { number } weight1 주름 맵 1 기여.
	 * @param { number } weight2 주름 맵 2 기여.
	 * @param { number } weight3 주름 맵 3 기여.
	 * @example <caption>표정 채널 가중치를 넣고 마무리하기</caption>
	 * import { HumanSkinRenderer } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const humanSkinRenderer = new HumanSkinRenderer(webGL2RenderingContext);
	 * humanSkinRenderer.setWrinkleMaps(true, 1.0, 0.8);
	 * const browRaiseWeight = 0.7;
	 * const squintWeight = 0.4;
	 * humanSkinRenderer.setWrinkleChannelWeight(0, browRaiseWeight, 0, 0);
	 * humanSkinRenderer.setWrinkleChannelWeight(5, 0, squintWeight, 0);
	 * humanSkinRenderer.finishWrinkleChannelWeights();
	 */
	setWrinkleChannelWeight(channelIndex, weight1, weight2, weight3) {
		this.#skinMaterial.setWrinkleChannelWeight(channelIndex, weight1, weight2, weight3);
	}

	//==============================================================================
	// 주름 채널 가중치 적용 마무리. (가중치가 있는 타일만 골라 비트마스크로, 셰이더가 빈 타일을 건너뛴다)
	//==============================================================================
	finishWrinkleChannelWeights() {
		this.#skinMaterial.finishWrinkleChannelWeights();
	}

	//==============================================================================
	// 눈 파라미터 설정. (UV 단위, 홍채 반경 / 동공 반경 / 홍채 평면 깊이)
	//==============================================================================
	/**
	 * @param { number } irisRadius 홍채 반경. (UV 단위, 기본 0.133)
	 * @param { number } pupilRadius 동공 반경. (UV 단위, 기본 0.04)
	 * @param { number } irisDepth 홍채 평면 깊이. (굴절 시차 세기, 기본 0.05)
	 */
	setEyeParameters(irisRadius, pupilRadius, irisDepth) {
		this.#skinMaterial.setEyeParameters(irisRadius, pupilRadius, irisDepth);
	}

	//==============================================================================
	// 눈꺼풀 감김 정도 설정. (0 = 뜬 눈, 1 = 감은 눈, 눈알을 눈꺼풀 그늘만큼 어둡게)
	//==============================================================================
	/**
	 * @param { number } eyeClosure 감긴 정도. (0 ~ 1 로 자른다, 0 뜬 눈, 1 감은 눈)
	 */
	setEyeClosure(eyeClosure) {
		this.#skinMaterial.setEyeClosure(eyeClosure);
	}

	//==============================================================================
	// 머리카락 파라미터 설정. (1차 / 2차 로브 시프트, 지수, 강도, 투과 강도, 뿌리 차폐)
	//==============================================================================
	/**
	 * @param { number[] } specularShift [1차, 2차]
	 * @param { number[] } specularPower [1차, 2차]
	 * @param { number[] } specularIntensity [1차, 2차, 투과]
	 * @param { number } rootShade 뿌리 차폐 세기. (0 이면 없음, 기본 0.45)
	 */
	setHairParameters(specularShift, specularPower, specularIntensity, rootShade) {
		this.#skinMaterial.setHairParameters(specularShift, specularPower, specularIntensity, rootShade);
	}

	//==============================================================================
	// 컷아웃 깊이 셰이더 프로그램 반환.
	//==============================================================================
	/**
	 * @returns { ShaderProgram } 컷아웃 깊이 셰이더 프로그램.
	 */
	getCutoutDepthShaderProgram() {
		return this.#cutoutDepthShaderProgram;
	}
}
