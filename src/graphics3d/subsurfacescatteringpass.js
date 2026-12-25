//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { FullscreenPass } from "../core/fullscreenpass.js";
import { SubsurfaceScatteringEffect } from "./subsurfacescatteringeffect.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const CLEAR_VALUE = [0, 0, 0, 0];
const SCATTERED_TEXTURE_UNIT = 0;
const IRRADIANCE_TEXTURE_UNIT = 1;
const ALBEDO_TEXTURE_UNIT = 2;

// 표면 아래 흐림 설정의 처음 값. (확산 프로필은 사람 피부, SubsurfaceScatteringEffect 와 같은 값)
const DEFAULT_SCATTER_WIDTH = 0.012;
const DEFAULT_FALLOFF_COLOR = System.Object.freeze([1.0, 0.37, 0.3]);
const DEFAULT_STRENGTH_COLOR = System.Object.freeze([0.48, 0.41, 0.28]);

// 흐린 조도와 흐리기 앞의 조도의 차이를 씬에 더하는 셰이더. (몸이 이미 조도 x 바탕색 + 반사를 그렸으니 차이만 더하면 조도만 흐린 것이 된다, 반사는 또렷하게 남는다)
const COMPOSE_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
uniform highp sampler2D scatteredTexture;
uniform highp sampler2D irradianceTexture;
uniform highp sampler2D albedoTexture;
out vec4 outputColor;
void main() {
	ivec2 texel = ivec2(gl_FragCoord.xy);
	vec4 irradiance = texelFetch(irradianceTexture, texel, 0);
	if (irradiance.a < 0.001) {
		discard;
	}
	outputColor = vec4((texelFetch(scatteredTexture, texel, 0).rgb - irradiance.rgb) * texelFetch(albedoTexture, texel, 0).rgb, 0.0);
}
`;


//==============================================================================
// 표면 아래 흐림 설정 맞추기. (주지 않은 칸은 처음 값, 수가 아니면 처음 값)
//==============================================================================
/**
 * @param { object | null | undefined } options - { isEnabled = false, scatterWidth = 0.012, falloffColor = [1, 0.37, 0.3], strengthColor = [0.48, 0.41, 0.28] }.
 * @returns { object } 설정. (새 객체)
 */
export function readSubsurfaceScatteringSettings(options) {
	const source = options !== null && options !== undefined ? options : {};
	const readColor = (color, defaultColor) => System.Array.isArray(color) && color.length >= 3 && color.slice(0, 3).every((value) => System.Number.isFinite(value)) ? color.slice(0, 3) : defaultColor.slice();
	return {
		isEnabled: source.isEnabled === true,
		scatterWidth: System.Number.isFinite(source.scatterWidth) ? System.Math.max(0, source.scatterWidth) : DEFAULT_SCATTER_WIDTH,
		falloffColor: readColor(source.falloffColor, DEFAULT_FALLOFF_COLOR),
		strengthColor: readColor(source.strengthColor, DEFAULT_STRENGTH_COLOR),
	};
}


//==============================================================================
// 표면 아래 흐림 패스. (피부가 받은 확산 조도만 화면에서 흐려 씬 판에 더한다, PostProcessStack 이 쥔다)
// - 씬 판에는 피부의 몸(조도 x 바탕색 + 반사)이 이미 그려져 있다. 그 피부를 셰이더의 subsurface 패스로 한 번 더 그려 확산 조도(rgb)와 흐림의 몫(a), 바탕색을 판 둘에 받고, 조도를 깊이를 보며 흐린 뒤 차이만 씬에 더한다.
//   씬 판이 판 하나 그대로라 피부가 아닌 재질의 프로그램과 멀티샘플은 건드리지 않는다. (유니티 HDRP 는 몸이 SSS 버퍼에 같이 쓰고, 여기는 켠 프레임에 피부만 한 번 더 그린다)
// - 깊이는 씬 판의 것을 옮겨 받는다. (blitFramebuffer) 그래서 앞을 가린 머리카락이나 옷 뒤의 살갗은 흐림에 들지 않는다. 멀티샘플이면 풀린 깊이라 살갗을 아주 조금 앞으로 당겨 그린다.
// - 흐리기는 SubsurfaceScatteringEffect 를 그대로 쓴다. (분리형 커널 17 표본 두 번)
// - 원근 보기만 한다. 직교 보기와 실수 색이 아닌 씬 판에서는 아무것도 하지 않는다.
//==============================================================================
/**
 * @private
 */
export class SubsurfaceScatteringPass extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { SubsurfaceScatteringEffect | null } */ #scatteringEffect = null;
	/** @private @type { FullscreenPass | null } */ #composePass = null;
	/** @private @type { object | null } */ #target = null; // 조도와 바탕색과 깊이의 판. ({ framebuffer, irradianceTexture, albedoTexture, depthTexture, width, height, depthFormat })
	/** @private @type { string } */ #profileKey = ""; // 커널을 지은 확산 프로필. (같으면 다시 셈하지 않는다)
	/** @private @type { object | null } */ #savedState = null; // begin 이 적은 상태. ({ framebuffer, viewport, isScissorTestEnabled })

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
	}

	//==============================================================================
	// 흐리기와 더하기의 셰이더 짓기. (처음 부를 때, 미리 짓기도 부른다)
	//==============================================================================
	readPasses() {
		if (this.#scatteringEffect === null) {
			const webGL2RenderingContext = this.#webGL2RenderingContext;
			this.#scatteringEffect = new SubsurfaceScatteringEffect(webGL2RenderingContext);
			this.#composePass = new FullscreenPass(webGL2RenderingContext, COMPOSE_FRAGMENTSHADER_SOURCE);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null); // 효과가 지은 판의 텍스처를 묶어 두지 않는다. (크기를 바꿀 때 지워지는데, 렌더러가 프레임 앞의 묶음으로 적어 두었다가 되돌리면 GL 오류가 난다)
		}
	}

	//==============================================================================
	// 셰이더를 지었는지.
	//==============================================================================
	/**
	 * @returns { boolean } 지었으면 true.
	 */
	isBuilt() {
		return this.#scatteringEffect !== null;
	}

	//==============================================================================
	// 판 짓기. (씬 판과 같은 크기, 깊이는 blitFramebuffer 가 받게 씬 판과 같은 형식의 텍스처)
	//==============================================================================
	/**
	 * @param { RenderTarget } sceneRenderTarget - 씬 판.
	 * @returns { boolean } 지었으면 true. (완성되지 않는 형식이면 false)
	 * @private
	 */
	prepareTarget(sceneRenderTarget) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const width = sceneRenderTarget.getWidth();
		const height = sceneRenderTarget.getHeight();
		const depthFormat = sceneRenderTarget.getUseDepthTexture() && !sceneRenderTarget.getUseStencil() ? webGL2RenderingContext.DEPTH_COMPONENT24 : sceneRenderTarget.getDepthInternalFormat();
		if (this.#target !== null && this.#target.width === width && this.#target.height === height && this.#target.depthFormat === depthFormat) {
			return this.#target.isComplete;
		}
		this.deleteTarget();
		const createTexture = (internalFormat, format, componentType) => {
			const texture = webGL2RenderingContext.createTexture();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, internalFormat, width, height, 0, format, componentType, null);
			const filter = format === webGL2RenderingContext.RGBA ? webGL2RenderingContext.LINEAR : webGL2RenderingContext.NEAREST;
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, filter);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, filter);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
			return texture;
		};
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		const irradianceTexture = createTexture(webGL2RenderingContext.RGBA16F, webGL2RenderingContext.RGBA, webGL2RenderingContext.HALF_FLOAT);
		const albedoTexture = createTexture(webGL2RenderingContext.RGBA16F, webGL2RenderingContext.RGBA, webGL2RenderingContext.HALF_FLOAT);
		let depthTexture = null;
		let depthAttachment = webGL2RenderingContext.DEPTH_ATTACHMENT;
		if (depthFormat === webGL2RenderingContext.DEPTH24_STENCIL8) {
			depthTexture = createTexture(depthFormat, webGL2RenderingContext.DEPTH_STENCIL, webGL2RenderingContext.UNSIGNED_INT_24_8);
			depthAttachment = webGL2RenderingContext.DEPTH_STENCIL_ATTACHMENT;
		}
		else {
			depthTexture = createTexture(depthFormat, webGL2RenderingContext.DEPTH_COMPONENT, depthFormat === webGL2RenderingContext.DEPTH_COMPONENT16 ? webGL2RenderingContext.UNSIGNED_SHORT : webGL2RenderingContext.UNSIGNED_INT);
		}
		const framebuffer = webGL2RenderingContext.createFramebuffer();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, irradianceTexture, 0);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT1, webGL2RenderingContext.TEXTURE_2D, albedoTexture, 0);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, depthAttachment, webGL2RenderingContext.TEXTURE_2D, depthTexture, 0);
		webGL2RenderingContext.drawBuffers([webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.COLOR_ATTACHMENT1]);
		const isComplete = webGL2RenderingContext.checkFramebufferStatus(webGL2RenderingContext.FRAMEBUFFER) === webGL2RenderingContext.FRAMEBUFFER_COMPLETE;
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		this.#target = { framebuffer: framebuffer, irradianceTexture: irradianceTexture, albedoTexture: albedoTexture, depthTexture: depthTexture, width: width, height: height, depthFormat: depthFormat, isComplete: isComplete };
		return isComplete;
	}

	//==============================================================================
	// 피부를 그릴 판 열기. (씬의 깊이를 옮겨 받고 비운다, 뒤이어 피부를 subsurface 패스로 그리고 end 를 부른다)
	//==============================================================================
	/**
	 * @param { RenderTarget } sceneRenderTarget - 불투명한 것을 다 그린 씬 판. (지금 묶인 것)
	 * @returns { boolean } 열었으면 true. (판을 짓지 못하면 묶음을 되돌리고 false)
	 */
	begin(sceneRenderTarget) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		this.#savedState = {
			framebuffer: webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING),
			viewport: webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT),
			isScissorTestEnabled: webGL2RenderingContext.isEnabled(webGL2RenderingContext.SCISSOR_TEST),
		};
		if (!this.prepareTarget(sceneRenderTarget)) {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, this.#savedState.framebuffer);
			this.#savedState = null;
			return false;
		}
		const target = this.#target;
		webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, sceneRenderTarget.getFramebuffer());
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, target.framebuffer);
		const depthBits = webGL2RenderingContext.DEPTH_BUFFER_BIT | (sceneRenderTarget.getUseStencil() ? webGL2RenderingContext.STENCIL_BUFFER_BIT : 0);
		webGL2RenderingContext.blitFramebuffer(0, 0, target.width, target.height, 0, 0, target.width, target.height, depthBits, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.framebuffer);
		webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, CLEAR_VALUE);
		webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 1, CLEAR_VALUE);
		if (this.#savedState.isScissorTestEnabled) {
			webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
		}
		if (sceneRenderTarget.getSampleCount() > 1) {
			webGL2RenderingContext.enable(webGL2RenderingContext.POLYGON_OFFSET_FILL);
			webGL2RenderingContext.polygonOffset(-1, -2);
		}
		return true;
	}

	//==============================================================================
	// 흐려서 씬에 더하기. (begin 뒤 피부를 다 그린 다음, 묶음과 뷰포트와 가위는 begin 앞으로 돌리고 그리기 상태는 부르는 쪽이 다시 건다)
	//==============================================================================
	/**
	 * @param { Matrix4 } projectionMatrix - 씬을 그린 원근 투영 행렬.
	 * @param { number } projectedHeight - 그 투영이 덮는 높이. (씬 판의 픽셀, 화면 사각형이 있으면 그 높이)
	 * @param { object } settings - readSubsurfaceScatteringSettings 의 결과.
	 */
	end(projectionMatrix, projectedHeight, settings) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const savedState = this.#savedState;
		const target = this.#target;
		this.#savedState = null;
		webGL2RenderingContext.disable(webGL2RenderingContext.POLYGON_OFFSET_FILL);
		webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
		webGL2RenderingContext.depthMask(false);

		// 1. 흐리기. (커널의 폭은 씬 판의 높이를 기준으로 셈하니, 투영이 판의 한 부분만 덮으면 시야각을 판 전체의 것으로 넓힌다)
		this.readPasses();
		const scatteringEffect = this.#scatteringEffect;
		scatteringEffect.resize(target.width, target.height);
		scatteringEffect.setScatterWidth(settings.scatterWidth);
		const profileKey = `${settings.falloffColor.join(",")}/${settings.strengthColor.join(",")}`;
		if (profileKey !== this.#profileKey) {
			this.#profileKey = profileKey;
			scatteringEffect.setProfile(settings.falloffColor, settings.strengthColor);
		}
		const elements = projectionMatrix.getElements();
		const fieldOfView = 2 * System.Math.atan(target.height / (System.Math.max(System.Math.abs(elements[5]), 1e-6) * System.Math.max(1, projectedHeight)));
		const nearDistance = elements[14] / (elements[10] - 1);
		const farDistance = elements[14] / (elements[10] + 1);
		scatteringEffect.render(target.irradianceTexture, target.depthTexture, fieldOfView, target.width / target.height, nearDistance, farDistance);

		// 2. 차이를 씬에 더하기.
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, savedState.framebuffer);
		webGL2RenderingContext.viewport(0, 0, target.width, target.height);
		if (savedState.isScissorTestEnabled) {
			webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
		}
		webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.blendFuncSeparate(webGL2RenderingContext.ONE, webGL2RenderingContext.ONE, webGL2RenderingContext.ZERO, webGL2RenderingContext.ONE);
		const composePass = this.#composePass;
		const textureList = [["scatteredTexture", SCATTERED_TEXTURE_UNIT, scatteringEffect.getResultTexture()], ["irradianceTexture", IRRADIANCE_TEXTURE_UNIT, target.irradianceTexture], ["albedoTexture", ALBEDO_TEXTURE_UNIT, target.albedoTexture]];
		composePass.useProgram();
		for (const [uniformName, unit, texture] of textureList) {
			webGL2RenderingContext.uniform1i(composePass.getUniformLocation(uniformName), unit);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + unit);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
		}
		composePass.draw();
		for (const [, unit] of textureList) {
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + unit);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		}
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		webGL2RenderingContext.bindVertexArray(null);
		webGL2RenderingContext.viewport(savedState.viewport[0], savedState.viewport[1], savedState.viewport[2], savedState.viewport[3]);
	}

	//==============================================================================
	// 판 지우기.
	//==============================================================================
	/**
	 * @private
	 */
	deleteTarget() {
		const target = this.#target;
		if (target === null) {
			return;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		webGL2RenderingContext.deleteFramebuffer(target.framebuffer);
		webGL2RenderingContext.deleteTexture(target.irradianceTexture);
		webGL2RenderingContext.deleteTexture(target.albedoTexture);
		webGL2RenderingContext.deleteTexture(target.depthTexture);
		this.#target = null;
	}

	//==============================================================================
	// 지우기.
	//==============================================================================
	/**
	 * @override
	 */
	destroy() {
		this.deleteTarget();
		if (this.#scatteringEffect !== null) {
			this.#scatteringEffect.destroy();
			this.#composePass.destroy();
			this.#scatteringEffect = null;
			this.#composePass = null;
			this.#profileKey = "";
		}
	}
}
