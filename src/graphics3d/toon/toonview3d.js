//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Component } from "../../core/component.js";
import { Rect } from "../../base/rect.js";
import { Camera3D } from "../camera3d.js";
import { ToonRenderer } from "./toonrenderer.js";
import { applyEngineFrameTime } from "../renderer3d.js";
import { reportShaderBuildFailure } from "../../core/graphic/shaderprogram.js";
import { WebGLStateCache } from "../../core/graphic/webglstatecache.js";
import { RenderTarget } from "../rendertarget.js";
import { QualityItem, readEngineQualitySettings } from "../../core/qualitysettings.js";


/**
 * @example <caption>노드 사각형 안에 툰 3D 장면 그리기</caption>
 * import { WorldNode, ToonView3D, ToonDrawQueue, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const node = new WorldNode();
 * node.setContentSizeXY(320, 240);
 * const view = node.addComponent(ToonView3D);
 * view.getCamera().setPerspective(0.8, 0.1, 100);
 * view.getCamera().lookAt(Vector3.create(0, 1.5, 3), Vector3.create(0, 0.5, 0), Vector3.create(0, 1, 0));
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createTranslation(0, 0.5, 0), "#f0b080");
 * const arrays = builder.readArrays();
 * const queue = new ToonDrawQueue();
 * let mesh = null;
 * view.setDrawCallback((renderer, camera) => {
 * 	if (mesh === null) {
 * 		mesh = renderer.createMesh(arrays);
 * 	}
 * 	queue.clear();
 * 	queue.addMesh(mesh, Matrix4.createIdentity());
 * 	queue.draw(renderer, camera);
 * });
 */


//==============================================================================
// 툰 3D 를 노드 사각형 안에 그리는 컴포넌트. (2D 노드 트리 사이에 3D 패스를 끼운다)
// - draw 에서: 노드의 내용 영역(0, 0, 내용 크기)을 지금 변환으로 드로잉 버퍼 픽셀의 사각형으로 옮기고(돌았으면 감싸는 사각형),
//   Graphic.runExternalPass 로 앞의 2D 묶음을 그리고 깊이를 비운 뒤, 렌더러의 화면 사각형(setScreenRect)을 걸고 그리기 함수를 부른다.
//   끝나면 화면 사각형을 풀고 restoreRenderState 로 2D 상태를 되돌린다.
// - 게임이 draw 앞에 같은 컨텍스트로 WebGL 을 직접 써도(그림자 지도 같은 것) 된다. 게임 프레임 버퍼를 묶었으면 들어올 때 것으로 돌려 두고 스텐실은 바꾸지 않는다. (Graphic.runExternalPass 머리말)
// - 렌더러는 처음 그릴 때 짓는다. 셰이더를 짓지 못하는 기기면 다시 짓지 않고 대체 그리기 함수(setFallbackDrawCallback)로 2D 를 그린다.
//   여러 노드가 렌더러 하나를 함께 쓰려면 setRenderer 로 넣는다.
// - 카메라(getCamera)의 가로 세로 비는 그릴 때마다 사각형의 비로 맞춘다. 3D 점 위의 2D 표시는 같은 카메라의 projectToView 로 셈한다.
// - 깊이 비우기: 부모 Mask 의 자르기 안이면 Adreno 660 함정(Graphic.clearDepthBuffer 머리말)이 있다. 자르기를 거는 쪽이
//   beginClipRect 앞에서 clearDepthBuffer 를 부르고 이 컴포넌트는 setDepthCleared(false) 로 둔다.
// - 그리기 함수: (renderer, camera, screenRect, webGL2RenderingContext, output) => void. screenRect 는 지금 프레임 버퍼에서 그릴 사각형(Rect, 픽셀, 왼쪽 위 원점)이다.
//   output 은 { outputFramebuffer, outputViewport } 다. 지금 묶인 프레임 버퍼(null 이면 캔버스)와 그 안의 GL 뷰포트([x, y, 너비, 높이], 정수, 왼쪽 아래 원점).
//   보통 ToonDrawQueue 에 담아 queue.draw(renderer, camera) 하거나 renderer.beginFrameWithCamera 와 endFrame 사이에 그린다.
//   ToonPostProcess 를 쓰면 renderer.clearScreenRect() 를 부르고 실수 렌더 타겟에 그린 뒤 end 에 output 의 프레임 버퍼와 뷰포트를 준다.
//   (그래야 렌더 스케일, 투명도 층과 상관없이 맞는 자리에 낸다)
//   후처리 뒤 그리기(ToonPostProcess.addAfterPostProcessPass, ToonDrawQueue 꼴의 isDrawnAfterPostProcess)는 그 end 안에서 끝 화면 판에 그리고 FXAA 와 함께 output 에 내므로
//   렌더 스케일(setRenderScale), 후처리의 해상도 배율과 상관없이 같은 자리에 맞는다. (2D 자르기의 가위는 판에 걸지 않고 output 에 낼 때 다시 건다)
// - 전역 알파(노드와 부모의 투명도를 곱한 값)와 이미지 틴트는 기본으로 걸지 않는다. setAlphaAndTintFollowing(true) 면 UI 와 함께 사라지고 물든다.
//==============================================================================
/**
 * @example <caption>3D 점 위에 2D 표시를 띄울 자리 셈하기</caption>
 * import { WorldNode, ToonView3D, Rect, Vector3 } from "./vanilla.js";
 * const node = new WorldNode();
 * node.setContentSizeXY(400, 300);
 * const view = node.addComponent(ToonView3D);
 * const camera = view.getCamera();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.setAspectRatio(400 / 300);
 * camera.lookAt(Vector3.create(0, 2, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
 * const labelPosition = camera.projectToView(0, 1, 0, Rect.create(0, 0, 400, 300));
 * const isLabelShown = labelPosition.isInFront && labelPosition.x >= 0 && labelPosition.x <= 400;
 */
export class ToonView3D extends Component {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { ToonRenderer | null } */ #renderer;
	/** @private @type { boolean } */ #isRendererFailed; // 렌더러를 짓지 못함. (다시 짓지 않음)
	/** @private @type { boolean } */ #isRendererOwned; // 렌더러를 스스로 지었는지. (컨텍스트를 잃었다 되살아나면 스스로 지은 것만 다시 짓는다)
	/** @private @type { number } */ #contextLossCount; // 렌더러와 배율 판을 지은 때까지 컨텍스트를 잃은 수. (달라졌으면 사라진 것이라 새로 짓는다)
	/** @private @type { Camera3D } */ #camera;
	/** @private @type { Function | null } */ #drawCallback;
	/** @private @type { Function | null } */ #fallbackDrawCallback; // (graphic, contentSize) => void
	/** @private @type { boolean } */ #isDepthCleared;
	/** @private @type { boolean } */ #isStencilEnabled; // 스텐실을 쓰는 장면인지. (기본 false)
	/** @private @type { Rect } */ #screenRect; // 이번 그리기의 화면 사각형. (드로잉 버퍼 픽셀, 왼쪽 위 원점)
	/** @private @type { number } */ #renderScale; // 3D 를 그리는 판의 배율. (1 이면 화면에 바로, 아니면 그 배율의 판에 그려 선형으로 늘여 얹는다)
	/** @private @type { boolean } */ #isRenderScaleQualityFollowing; // 렌더 스케일이 품질 항목 renderScale 을 따르는지. (처음 따름, setRenderScale 을 부르면 끈다)
	/** @private @type { number } */ #appliedQualityChangeSerial; // 마지막으로 건 품질 설정 바뀜 차례 번호. (-1 이면 다음 그리기에서 다시 건다)
	/** @private @type { RenderTarget | null } */ #renderScaleTarget; // 배율 판. (처음 쓸 때 짓는다, 전역 알파와 틴트를 걸 때도 쓴다)
	/** @private @type { number } */ #renderScaleSampleCount; // 배율 판을 지을 때 바란 표본 수. (화면 표본 수, 바뀌면 판을 다시 짓는다)
	/** @private @type { boolean } */ #isAlphaAndTintFollowing; // 전역 알파와 이미지 틴트를 따르는지. (기본 false)
	/** @private @type { Rect } */ #drawScreenRect; // 그리기 함수에 넘기는 사각형. (배율 판에 그리면 판 전체)
	/** @private @type { object } */ #output; // 그리기 함수에 넘기는 출력. ({ outputFramebuffer, outputViewport }, 러스트 판 ToonViewOutput)

	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.setComponentType("ToonView3D");
		this.#renderer = null;
		this.#isRendererFailed = false;
		this.#isRendererOwned = false;
		this.#contextLossCount = 0;
		this.#camera = new Camera3D();
		this.#drawCallback = null;
		this.#fallbackDrawCallback = null;
		this.#isDepthCleared = true;
		this.#isStencilEnabled = false;
		this.#screenRect = Rect.create(0, 0, 0, 0);
		this.#renderScale = 1;
		this.#isRenderScaleQualityFollowing = true;
		this.#appliedQualityChangeSerial = -1;
		this.#renderScaleTarget = null;
		this.#renderScaleSampleCount = 0;
		this.#isAlphaAndTintFollowing = false;
		this.#drawScreenRect = Rect.create(0, 0, 0, 0);
		this.#output = { outputFramebuffer: null, outputViewport: [0, 0, 0, 0] };
	}

	//==============================================================================
	// 렌더 스케일 설정. (3D 만 이 배율의 판에 그려 선형 거르기로 늘여 얹는다, UI 는 기기 화소 그대로. 유니티 URP renderScale, 언리얼 화면 비율과 같은 뜻)
	// - 1(기본)이면 지금처럼 화면에 바로 그린다. 1 이 아니면 판(내용 영역의 화면 크기 x 배율, 깊이 포함, 캔버스가 안티에일리어싱이면 멀티샘플 4)에
	//   투명하게 비운 뒤 그리고, 2D 그리기 길로 source-over 로 얹는다. (2D 자르기를 따르고, 3D 가 덮지 않은 곳은 아래 2D 가 비친다)
	// - 판은 제 깊이를 쓰므로 setDepthCleared(false) 로 앞의 3D 깊이를 이어 쓰던 것은 배율이 1 일 때만 된다.
	// - 그리기 함수는 넘겨받은 출력(output)의 프레임 버퍼와 뷰포트로 내야 배율과 상관없이 맞는 자리에 낸다. (ToonPostProcess.end 같은 것)
	// - 부르면 품질 항목 renderScale 을 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	// - 품질 항목 renderScale 은 카메라 그림 판 하나에 한 번만 걸린다. (유니티 URP 의 renderScale 이 카메라 색 판만 줄이고 그 판 위의 후처리는 다시 줄이지 않는 것과 같다)
	//   이 뷰의 그리기 함수 안에서 쓰는 ToonPostProcess 는 이미 줄인 screenRect 크기로 짓고 해상도 배율에 renderScale 을 곱하지 않는다. (곱하면 0.8 x 0.8 = 0.64 로 두 번 준다)
	//==============================================================================
	/**
	 * @param { number } renderScale - 배율. (0.05 ~ 4, 1 이면 화면에 바로, 수가 아니면 1)
	 * @example <caption>3D 만 반 해상도로 그리기</caption>
	 * import { WorldNode, ToonView3D } from "./vanilla.js";
	 * const node = new WorldNode();
	 * node.setContentSizeXY(320, 240);
	 * const view = node.addComponent(ToonView3D);
	 * view.setRenderScale(0.5);
	 * const renderScale = view.getRenderScale();
	 */
	setRenderScale(renderScale) {
		this.#isRenderScaleQualityFollowing = false;
		this.#applyRenderScale(renderScale);
	}

	//==============================================================================
	// 렌더 스케일 걸기. (따름을 건드리지 않는다, setRenderScale 과 품질 따름이 같이 쓴다)
	//==============================================================================
	/**
	 * @param { number } renderScale - 배율.
	 */
	#applyRenderScale(renderScale) {
		if (typeof renderScale !== "number" || !System.Number.isFinite(renderScale)) {
			this.#renderScale = 1;
			return;
		}
		this.#renderScale = System.Math.max(0.05, System.Math.min(4, renderScale));
	}

	//==============================================================================
	// 렌더 스케일 반환.
	//==============================================================================
	/**
	 * @returns { number } 배율. (1 이면 화면에 바로 그린다)
	 */
	getRenderScale() {
		return this.#renderScale;
	}

	//==============================================================================
	// 품질 항목을 따를지 설정. (유니티 카메라의 'Use settings from Render Pipeline Asset' 꼴)
	// - 툰 뷰가 따르는 항목은 renderScale 하나다. 다른 항목은 무시한다.
	// - true 면 다음 그리기에서 품질 설정의 지금 값을 다시 건다. false 면 지금 값을 그대로 둔다. 엔진이 없으면 따르지 않고 지금 값을 쓴다.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목. (QualityItem.renderScale)
	 * @param { boolean } isFollowing - 따를지.
	 * @example <caption>렌더 스케일을 품질 단계에 다시 맡기기</caption>
	 * import { WorldNode, ToonView3D, QualityItem } from "./vanilla.js";
	 * const node = new WorldNode();
	 * node.setContentSizeXY(320, 240);
	 * const view = node.addComponent(ToonView3D);
	 * view.setRenderScale(0.5);
	 * view.setQualityFollowing(QualityItem.renderScale, true);
	 * const isFollowing = view.isQualityFollowing(QualityItem.renderScale);
	 */
	setQualityFollowing(item, isFollowing) {
		if (item !== QualityItem.renderScale) {
			return;
		}
		this.#isRenderScaleQualityFollowing = isFollowing === true;
		if (this.#isRenderScaleQualityFollowing) {
			this.#appliedQualityChangeSerial = -1;
		}
	}

	//==============================================================================
	// 품질 항목을 따르는지 반환.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목.
	 * @returns { boolean } 따르면 true. (툰 뷰가 따르지 않는 항목이면 false)
	 */
	isQualityFollowing(item) {
		if (item !== QualityItem.renderScale) {
			return false;
		}
		return this.#isRenderScaleQualityFollowing;
	}

	//==============================================================================
	// Graphic 의 전역 알파와 이미지 틴트를 따를지 설정. (기본 false, 3D 를 화면에 바로 그려 둘 다 걸지 않는다)
	// - true 면 노드와 부모의 투명도(WorldNode.setLocalOpacity)에 따라 3D 도 2D 그림처럼 함께 사라지고, 그릴 때 걸려 있는 이미지 틴트(Graphic.setImageTintColor)가 걸린다.
	// - 전역 알파가 1 이고 틴트가 없는 동안은 켜도 지금처럼 화면에 바로 그린다. (더 드는 것이 없다)
	//   알파가 1 보다 작거나 틴트가 있으면 화면 크기의 판(깊이 포함, 화면과 같은 표본 수)에 투명하게 비운 뒤 그리고 한 장으로 얹는다. (겹친 3D 끼리 비치지 않는다)
	// - 판은 제 깊이를 쓰므로 setDepthCleared(false) 로 앞의 3D 깊이를 이어 쓰던 것은 알파가 1 일 때만 된다.
	// - 대체 그리기 함수(setFallbackDrawCallback)의 2D 는 이 설정과 상관없이 전역 알파를 따른다.
	//==============================================================================
	/**
	 * @param { boolean } isFollowing - 따를지.
	 * @example <caption>UI 판과 함께 사라지는 3D 뷰</caption>
	 * import { WorldNode, ToonView3D } from "./vanilla.js";
	 * const panelNode = new WorldNode();
	 * panelNode.setContentSizeXY(320, 240);
	 * const viewNode = new WorldNode();
	 * viewNode.setContentSizeXY(320, 240);
	 * panelNode.addChild(viewNode);
	 * const view = viewNode.addComponent(ToonView3D);
	 * view.setAlphaAndTintFollowing(true);
	 * panelNode.setLocalOpacity(0.5);
	 * const isFollowing = view.isAlphaAndTintFollowing();
	 */
	setAlphaAndTintFollowing(isFollowing) {
		this.#isAlphaAndTintFollowing = isFollowing === true;
	}

	//==============================================================================
	// Graphic 의 전역 알파와 이미지 틴트를 따르는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 따르면 true. (처음 false)
	 */
	isAlphaAndTintFollowing() {
		return this.#isAlphaAndTintFollowing;
	}

	//==============================================================================
	// 품질 설정 따르기. (그리기 입구에서 부른다, 엔진이 있고 바뀜 차례 번호가 달라졌을 때만 건다)
	//==============================================================================
	/**
	 * @private
	 */
	followQualitySettings() {
		if (!this.#isRenderScaleQualityFollowing) {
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
		this.#applyRenderScale(qualitySettings.getValue(QualityItem.renderScale));
	}

	//==============================================================================
	// 그리기 함수 설정. ((renderer, camera, screenRect, webGL2RenderingContext, output) => void, null 이면 그리지 않음)
	// - screenRect 는 지금 프레임 버퍼에서 그릴 사각형(Rect, 픽셀, 왼쪽 위 원점, 그리기마다 고쳐 쓰는 같은 객체)이다.
	// - output 은 { outputFramebuffer, outputViewport } 다. outputFramebuffer 는 지금 묶인 프레임 버퍼(null 이면 캔버스),
	//   outputViewport 는 그 안의 GL 뷰포트([x, y, 너비, 높이], 정수, 왼쪽 아래 원점)다. (러스트 판 ToonViewOutput 의 output_framebuffer, output_viewport)
	//   ToonPostProcess.end 처럼 따로 내는 것은 이 둘로 내야 렌더 스케일, 투명도 층과 상관없이 맞는 자리에 낸다.
	//==============================================================================
	/**
	 * @param { Function | null } drawCallback - (renderer, camera, screenRect, webGL2RenderingContext, output) => void. (null 이면 그리지 않음)
	 * @example <caption>노드 사각형 안에 HDR 마무리를 걸어 그리기</caption>
	 * import { WorldNode, ToonView3D, ToonPostProcess } from "./vanilla.js";
	 * const node = new WorldNode();
	 * node.setContentSizeXY(320, 240);
	 * const view = node.addComponent(ToonView3D);
	 * let postProcess = null;
	 * view.setDrawCallback((renderer, camera, screenRect, webGL2RenderingContext, output) => {
	 * 	if (postProcess === null) {
	 * 		postProcess = new ToonPostProcess(webGL2RenderingContext, screenRect.size.x, screenRect.size.y);
	 * 		renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * 	}
	 * 	renderer.clearScreenRect();
	 * 	postProcess.resize(screenRect.size.x, screenRect.size.y);
	 * 	postProcess.begin([0.05, 0.05, 0.08]);
	 * 	renderer.beginFrameWithCamera(camera);
	 * 	renderer.endFrame();
	 * 	postProcess.end(output.outputFramebuffer, output.outputViewport);
	 * });
	 */
	setDrawCallback(drawCallback) {
		this.#drawCallback = drawCallback;
	}

	//==============================================================================
	// 대체 그리기 함수 설정. (렌더러를 짓지 못한 기기에서 2D 로, (graphic, contentSize) => void)
	//==============================================================================
	/**
	 * @param { Function | null } fallbackDrawCallback - (graphic, contentSize) => void. 렌더러를 짓지 못한 기기에서 부른다. (null 이면 그리지 않음)
	 * @example <caption>툰 렌더러를 못 짓는 기기에서는 바탕만 칠하기</caption>
	 * import { WorldNode, ToonView3D, Rect } from "./vanilla.js";
	 * const node = new WorldNode();
	 * node.setContentSizeXY(320, 240);
	 * const view = node.addComponent(ToonView3D);
	 * view.setFallbackDrawCallback((graphic, contentSize) => {
	 * 	graphic.setFillColor("#203040");
	 * 	graphic.drawRect(Rect.create(0, 0, contentSize.x, contentSize.y));
	 * });
	 */
	setFallbackDrawCallback(fallbackDrawCallback) {
		this.#fallbackDrawCallback = fallbackDrawCallback;
	}

	//==============================================================================
	// 그리기 전에 깊이를 비울지 설정. (기본 true)
	//==============================================================================
	/**
	 * @param { boolean } isDepthCleared - 그리기 전에 깊이를 비울지. (부모 Mask 의 자르기 안이면 false 로 두고 자르는 쪽이 비운다)
	 * @example <caption>자르기 안에서 깊이 비우기를 맡기기</caption>
	 * import { WorldNode, ToonView3D } from "./vanilla.js";
	 * const node = new WorldNode();
	 * node.setContentSizeXY(200, 200);
	 * const view = node.addComponent(ToonView3D);
	 * view.setDepthCleared(false);
	 */
	setDepthCleared(isDepthCleared) {
		this.#isDepthCleared = isDepthCleared;
	}

	//==============================================================================
	// 스텐실을 쓰는 장면인지 설정. (기본 false, 그리기 함수가 StencilState 를 준 그리기를 하면 켠다)
	// - 켜면 판에 그려 얹는 때(렌더 스케일이 1 이 아니거나 전역 알파와 틴트를 걸 때)의 판에 스텐실을 붙인다. 화면은 늘 스텐실이 있어 화면에 바로 그릴 때는 달라지는 것이 없다.
	// - 2D 자르기(스크롤 뷰, 마스크) 안이면 화면의 스텐실이 자르기 것이라, 켠 뷰는 렌더 스케일이 1 이어도 판에 그려 얹는다.
	//==============================================================================
	/**
	 * @param { boolean } isStencilEnabled - 스텐실을 쓰면 true.
	 * @example <caption>스텐실을 쓰는 3D 뷰</caption>
	 * import { WorldNode, ToonView3D } from "./vanilla.js";
	 * const node = new WorldNode();
	 * node.setContentSizeXY(200, 200);
	 * const view = node.addComponent(ToonView3D);
	 * view.setStencilEnabled(true);
	 * if (!view.isStencilEnabled()) {
	 * 	throw new Error("stencil is off");
	 * }
	 */
	setStencilEnabled(isStencilEnabled) {
		const safeStencilEnabled = isStencilEnabled === true;
		if (safeStencilEnabled === this.#isStencilEnabled) {
			return;
		}
		this.#isStencilEnabled = safeStencilEnabled;
		// 판의 깊이 꼴이 바뀌니 다음 그리기에서 다시 짓는다.
		this.#renderScaleSampleCount = -1;
	}

	//==============================================================================
	// 스텐실을 쓰는 장면인지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 스텐실을 쓰면 true.
	 */
	isStencilEnabled() {
		return this.#isStencilEnabled;
	}

	//==============================================================================
	// 그리기 전에 깊이를 비우는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 그리기 전에 깊이를 비우면 true.
	 */
	isDepthCleared() {
		return this.#isDepthCleared;
	}

	//==============================================================================
	// 렌더러 넣기. (여러 노드가 하나를 함께 쓸 때, null 이면 처음 그릴 때 짓는다)
	// - 그래픽 컨텍스트를 잃었다 되살아나면 넣은 렌더러는 게임이 새로 지어 다시 넣는다. 스스로 지은 렌더러는 다음에 그릴 때 새로 짓는다.
	//==============================================================================
	/**
	 * @param { ToonRenderer | null } renderer - 함께 쓸 렌더러. (null 이면 처음 그릴 때 짓는다)
	 * @example <caption>두 노드가 렌더러 하나를 함께 쓰기</caption>
	 * import { WorldNode, ToonView3D } from "./vanilla.js";
	 * const leftNode = new WorldNode();
	 * leftNode.setContentSizeXY(200, 200);
	 * const rightNode = new WorldNode();
	 * rightNode.setContentSizeXY(200, 200);
	 * const leftView = leftNode.addComponent(ToonView3D);
	 * const rightView = rightNode.addComponent(ToonView3D);
	 * leftView.setDrawCallback((renderer) => {
	 * 	if (rightView.getRenderer() === null) {
	 * 		rightView.setRenderer(renderer);
	 * 	}
	 * });
	 */
	setRenderer(renderer) {
		this.#renderer = renderer;
		this.#isRendererFailed = false;
		this.#isRendererOwned = false;
	}

	//==============================================================================
	// 렌더러 반환. (아직 짓지 않았거나 짓지 못했으면 null)
	//==============================================================================
	/**
	 * @returns { ToonRenderer | null } 렌더러. (아직 짓지 않았거나 짓지 못했으면 null)
	 */
	getRenderer() {
		return this.#renderer;
	}

	//==============================================================================
	// 렌더러를 짓지 못했는지.
	//==============================================================================
	/**
	 * @returns { boolean } 렌더러를 짓지 못했으면 true. (그때는 대체 그리기 함수로 그린다)
	 */
	isRendererFailed() {
		return this.#isRendererFailed;
	}

	//==============================================================================
	// 카메라 반환.
	//==============================================================================
	/**
	 * @returns { Camera3D } 이 컴포넌트의 카메라. (가로 세로 비는 그릴 때마다 사각형에 맞춘다)
	 */
	getCamera() {
		return this.#camera;
	}

	//==============================================================================
	// 지난 그리기의 화면 사각형 반환. (드로잉 버퍼 픽셀)
	//==============================================================================
	/**
	 * @returns { Rect } 드로잉 버퍼 픽셀의 사각형. (왼쪽 위가 원점, 아직 그리지 않았으면 빈 사각형, 복사본)
	 */
	getScreenRect() {
		return this.#screenRect.clone();
	}

	//==============================================================================
	// 렌더러 읽기. (처음이면 짓고, 짓지 못하면 null 이고 다시 짓지 않는다)
	//==============================================================================
	/**
	 * @param { object } graphic - Graphic
	 * @returns { ToonRenderer | null } 렌더러. (짓지 못했으면 null)
	 */
	readRenderer(graphic) {
		this.forgetLostResources(graphic.getWebGL2RenderingContext());
		if (this.#renderer !== null || this.#isRendererFailed) {
			return this.#renderer;
		}
		graphic.flushBatch();
		try {
			const webGL2RenderingContext = graphic.getWebGL2RenderingContext();
			this.#renderer = new ToonRenderer(webGL2RenderingContext);
			this.#isRendererOwned = true;
		}
		catch (error) {
			System.console.error("[ToonView3D] 툰 렌더러를 짓지 못해 대체 그리기로 갑니다.", error);
			this.#renderer = null;
			// 셰이더 탓이면 게임에 한 번 알리고 다시 짓지 않는다. 컨텍스트를 잃은 탓이면 알리지도 기억하지도 않고, 되살린 뒤 다시 짓는다.
			if (reportShaderBuildFailure(graphic.getWebGL2RenderingContext(), "ToonRenderer", error)) {
				this.#isRendererFailed = true;
			}
		}
		graphic.restoreRenderState();
		return this.#renderer;
	}

	//==============================================================================
	// 내용 영역을 드로잉 버퍼 픽셀의 사각형으로. (지금 변환으로 네 귀를 옮겨 감싸는 사각형)
	//==============================================================================
	/**
	 * @param { object } graphic - Graphic. (지금 변환을 읽는다)
	 * @param { object } contentSize - Vector2
	 */
	refreshScreenRect(graphic, contentSize) {
		const transformMatrix = graphic.getTransformMatrix();
		const cornerXList = [0, contentSize.x, 0, contentSize.x];
		const cornerYList = [0, 0, contentSize.y, contentSize.y];
		let minimumX = System.Infinity;
		let minimumY = System.Infinity;
		let maximumX = -System.Infinity;
		let maximumY = -System.Infinity;
		for (let cornerIndex = 0; cornerIndex < 4; ++cornerIndex) {
			const cornerX = cornerXList[cornerIndex];
			const cornerY = cornerYList[cornerIndex];
			const screenX = transformMatrix.a * cornerX + transformMatrix.c * cornerY + transformMatrix.e;
			const screenY = transformMatrix.b * cornerX + transformMatrix.d * cornerY + transformMatrix.f;
			minimumX = System.Math.min(minimumX, screenX);
			minimumY = System.Math.min(minimumY, screenY);
			maximumX = System.Math.max(maximumX, screenX);
			maximumY = System.Math.max(maximumY, screenY);
		}
		const screenRect = this.#screenRect;
		screenRect.position.x = minimumX;
		screenRect.position.y = minimumY;
		screenRect.size.x = maximumX - minimumX;
		screenRect.size.y = maximumY - minimumY;
	}

	//==============================================================================
	// 출력.
	//==============================================================================
	/**
	 * @override
	 * @param { object } graphic - Graphic
	 */
	draw(graphic) {
		const node = this.getNode();
		const contentSize = node.getContentSize();
		if (contentSize.x <= 0 || contentSize.y <= 0) {
			return;
		}
		this.followQualitySettings();
		const renderer = this.readRenderer(graphic);
		if (renderer === null) {
			const fallbackDrawCallback = this.#fallbackDrawCallback;
			if (fallbackDrawCallback !== null) {
				fallbackDrawCallback(graphic, contentSize);
			}
			return;
		}
		const drawCallback = this.#drawCallback;
		if (drawCallback === null) {
			return;
		}
		this.refreshScreenRect(graphic, contentSize);
		const screenRect = this.#screenRect;
		const screenX = screenRect.position.x;
		const screenY = screenRect.position.y;
		const screenWidth = screenRect.size.x;
		const screenHeight = screenRect.size.y;
		if (screenWidth <= 0 || screenHeight <= 0) {
			return;
		}
		const camera = this.#camera;
		camera.setAspectRatio(screenWidth / screenHeight);
		applyEngineFrameTime(renderer); // 셰이더 시간 애니메이션의 프레임 시각. (그리기 함수가 렌더러를 바로 써도 엔진 시각)
		// 2D 자르기 안의 화면 스텐실은 자르기 것이라, 스텐실을 쓰는 장면은 제 스텐실이 있는 판에 그려 얹는다.
		let isDrawnToTarget = this.#renderScale !== 1 || (this.#isStencilEnabled && graphic.isClipped());
		if (this.#isAlphaAndTintFollowing) {
			const globalAlpha = graphic.getGlobalAlpha();
			const imageTintColor = graphic.getImageTintColor();
			if (globalAlpha <= 0) {
				return;
			}
			isDrawnToTarget = isDrawnToTarget || globalAlpha < 1 || (imageTintColor !== null && imageTintColor.alpha > 0);
		}
		if (isDrawnToTarget && this.drawWithRenderScale(graphic, renderer, drawCallback)) {
			return;
		}
		const drawScreenRect = this.#drawScreenRect;
		const output = this.#output;
		graphic.runExternalPass((webGL2RenderingContext) => {
			this.#writeOutput(graphic, screenX, screenY, screenWidth, screenHeight);
			renderer.setScreenRect(screenX, screenY, screenWidth, screenHeight);
			try {
				drawCallback(renderer, camera, drawScreenRect, webGL2RenderingContext, output);
			}
			finally {
				renderer.clearScreenRect();
			}
		}, { clearDepth: this.#isDepthCleared });
	}

	//==============================================================================
	// 그리기 함수에 넘길 사각형과 출력 채우기. (출력은 지금 묶인 프레임 버퍼와 그 안의 GL 뷰포트, 왼쪽 아래 원점, 러스트 판 read_output)
	// - 사각형은 지금 뷰포트 안의 픽셀(왼쪽 위 원점)이다. 뷰포트는 정수 픽셀로 반올림한다. (GL 뷰포트는 정수)
	//==============================================================================
	/**
	 * @private
	 * @param { object } graphic - Graphic
	 * @param { number } x - 왼쪽. (뷰포트 픽셀, 왼쪽 위 원점)
	 * @param { number } y - 위. (뷰포트 픽셀, 왼쪽 위 원점)
	 * @param { number } width - 너비.
	 * @param { number } height - 높이.
	 */
	#writeOutput(graphic, x, y, width, height) {
		const drawScreenRect = this.#drawScreenRect;
		drawScreenRect.position.x = x;
		drawScreenRect.position.y = y;
		drawScreenRect.size.x = width;
		drawScreenRect.size.y = height;
		const output = this.#output;
		const viewport = graphic.getCurrentViewport();
		output.outputFramebuffer = graphic.getCurrentFramebuffer();
		const outputWidth = System.Math.max(1, System.Math.round(width));
		const outputHeight = System.Math.max(1, System.Math.round(height));
		const outputViewport = output.outputViewport;
		outputViewport[0] = viewport.position.x + System.Math.round(x);
		outputViewport[1] = viewport.position.y + viewport.height - System.Math.round(y) - outputHeight;
		outputViewport[2] = outputWidth;
		outputViewport[3] = outputHeight;
	}

	//==============================================================================
	// 배율 판 읽기. (없거나 크기가 다르면 짓거나 고친다, 못 지으면 null)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 컨텍스트.
	 * @param { number } width - 판 너비. (픽셀)
	 * @param { number } height - 판 높이. (픽셀)
	 * @param { number } sampleCount - 판 표본 수. (화면 표본 수, Graphic.getScreenSampleCount)
	 * @returns { RenderTarget | null } 배율 판.
	 */
	readRenderScaleTarget(webGL2RenderingContext, width, height, sampleCount) {
		let target = this.#renderScaleTarget;
		// 화면 표본 수가 바뀌었으면 판을 다시 짓는다. (품질 설정 screenMsaaSampleCount 를 실행 중 바꾼 때)
		if (target !== null && this.#renderScaleSampleCount !== sampleCount) {
			target.destroy();
			target = null;
			this.#renderScaleTarget = null;
		}
		if (target === null) {
			try {
				// 화면이 멀티샘플이면 판도 같은 표본 수의 멀티샘플로 그린다. (러스트 판과 같다)
				target = new RenderTarget(webGL2RenderingContext, width, height, true, { sampleCount: sampleCount, depthBits: 24, useStencil: this.#isStencilEnabled });
			}
			catch (error) {
				System.console.error("[ToonView3D] 렌더 스케일 판을 짓지 못해 화면에 바로 그립니다.", error);
				this.#renderScale = 1;
				return null;
			}
			this.#renderScaleTarget = target;
			this.#renderScaleSampleCount = sampleCount;
			return target;
		}
		if (target.getWidth() !== width || target.getHeight() !== height) {
			target.resize(width, height);
		}
		return target;
	}

	//==============================================================================
	// 판에 그려 얹기. (렌더 스케일이 1 이 아니거나, 전역 알파와 틴트를 걸 때)
	// - 배율이 1 이 아니면 판 전체를 화면 사각형에 늘여 얹는다.
	// - 배율이 1 이면 판을 화면 화소에 맞춰 놓고 그 안의 제자리에 그려, 화면에 바로 그린 것과 화소가 같은 자리다. (움직이는 동안 판 크기가 바뀌지 않게 소수 자리 몫의 한 줄을 더 둔다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } graphic - Graphic
	 * @param { ToonRenderer } renderer - 렌더러.
	 * @param { Function } drawCallback - 그리기 함수.
	 * @returns { boolean } 얹었으면 true. (판을 짓지 못했으면 false, 화면에 바로 그린다)
	 */
	drawWithRenderScale(graphic, renderer, drawCallback) {
		const screenRect = this.#screenRect;
		const camera = this.#camera;
		const renderScale = this.#renderScale;
		let compositeX = screenRect.position.x;
		let compositeY = screenRect.position.y;
		let compositeWidth = screenRect.size.x;
		let compositeHeight = screenRect.size.y;
		let targetWidth = System.Math.max(1, System.Math.round(compositeWidth * renderScale));
		let targetHeight = System.Math.max(1, System.Math.round(compositeHeight * renderScale));
		let drawX = 0;
		let drawY = 0;
		let drawWidth = targetWidth;
		let drawHeight = targetHeight;
		if (renderScale === 1) {
			compositeX = System.Math.floor(screenRect.position.x);
			compositeY = System.Math.floor(screenRect.position.y);
			targetWidth = System.Math.ceil(screenRect.size.x) + 1;
			targetHeight = System.Math.ceil(screenRect.size.y) + 1;
			compositeWidth = targetWidth;
			compositeHeight = targetHeight;
			drawX = screenRect.position.x - compositeX;
			drawY = screenRect.position.y - compositeY;
			drawWidth = screenRect.size.x;
			drawHeight = screenRect.size.y;
		}
		const drawScreenRect = this.#drawScreenRect;
		const output = this.#output;
		// 판을 다시 짓거나 크기를 바꾸기 전에, 지난번 판을 쓰는 앞의 2D 묶음을 먼저 그린다.
		graphic.flushBatch();
		const target = this.readRenderScaleTarget(graphic.getWebGL2RenderingContext(), targetWidth, targetHeight, graphic.getScreenSampleCount());
		if (target === null) {
			return false;
		}
		target.render(graphic, (webGL2RenderingContext) => {
			this.#writeOutput(graphic, drawX, drawY, drawWidth, drawHeight);
			renderer.setScreenRect(drawX, drawY, drawWidth, drawHeight);
			try {
				drawCallback(renderer, camera, drawScreenRect, webGL2RenderingContext, output);
			}
			finally {
				renderer.clearScreenRect();
			}
		});

		// 판을 단위 행렬, 흰색으로 source-over 로 얹는다. (판은 미리 곱한 알파, 텍스처는 아래가 0 행, 선형 거르기)
		// 따르지 않으면 3D 를 화면에 바로 그릴 때처럼 전역 알파와 틴트는 걸지 않는다.
		graphic.pushState();
		graphic.resetTransform();
		if (!this.#isAlphaAndTintFollowing) {
			graphic.setGlobalAlpha(1);
			graphic.setImageTintColor(null);
		}
		graphic.setBlendMode("source-over");
		const floatCount = graphic.writeQuad(0, compositeX, compositeY, compositeX + compositeWidth, compositeY + compositeHeight, 0, 1, 1, 0);
		graphic.drawVertices(floatCount / 4, target.getColorTexture(), graphic.getWhiteColor());
		graphic.popState();
		return true;
	}

	//==============================================================================
	// 컨텍스트를 잃었다 되살아났으면 사라진 배율 판과 스스로 지은 렌더러를 잊기. (다음에 쓸 때 새로 짓는다)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 그릴 컨텍스트.
	 */
	forgetLostResources(webGL2RenderingContext) {
		const contextLossCount = WebGLStateCache.attach(webGL2RenderingContext).getContextLossCount();
		if (this.#contextLossCount === contextLossCount) {
			return;
		}
		this.#contextLossCount = contextLossCount;
		this.#renderScaleTarget = null;
		if (this.#isRendererOwned) {
			this.#renderer = null;
			this.#isRendererOwned = false;
		}
	}

	//==============================================================================
	// 노드에서 떨어짐. (배율 판을 지운다, 다시 붙으면 처음 쓸 때 다시 짓는다)
	//==============================================================================
	/**
	 * @override
	 * @param { object } node - 떨어진 노드.
	 */
	detach(node) {
		super.detach(node);
		if (this.#renderScaleTarget !== null) {
			this.#renderScaleTarget.destroy();
			this.#renderScaleTarget = null;
		}
	}

	//==============================================================================
	// 내용 영역 안에서만 그리는지 반환. (가위로 자른다)
	//==============================================================================
	/**
	 * @override
	 * @returns { boolean } 늘 true.
	 */
	isDrawnInsideContent() {
		return true;
	}
}
