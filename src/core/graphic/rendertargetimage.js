//==============================================================================
// 포함 모듈 목록.
//==============================================================================
import { Object } from "../../base/object.js";


//==============================================================================
// 렌더 타깃 그림. (RenderTarget 의 색 텍스처를 복사하지 않고 2D 그림처럼 쓰는 살아 있는 그림, 유니티의 RawImage 에 넣은 RenderTexture 자리)
// - RenderTarget.getColorImage 가 준다. HTMLImageElement 나 캔버스처럼 width, height 가 있고 Sprite, UIImageView, ImageScroller, Animation, Frame 과
//   Graphic 의 그림 그리기(drawImage 와 그 형제들)가 그림으로 받는다. 틴트, 전역 알파, 자르기, 섞기, 조각, 나인 슬라이스가 보통 그림과 같게 걸린다.
// - 타깃의 지금 텍스처와 크기를 따라간다. 타깃의 크기를 바꾸면 그림 크기도 바뀌고, 지우면 크기가 0 이 되어 아무것도 그리지 않는다. 다시 지으면 다시 그린다.
// - 조각 사각형은 보통 그림처럼 왼쪽 위가 원점이다. (GL 렌더 텍스처는 아래 줄이 0 행이라 Graphic 이 뒤집어 읽는다)
// - 픽셀은 미리 곱한 알파, 화면 색(sRGB 값 그대로)으로 읽는다. 실수 색(RGBA16F) 타깃은 값 그대로 그려 0 ~ 1 밖이 잘린다. (HDR 은 ToonPostProcess 로 마무리한 RGBA8 타깃을 쓴다)
// - 거르기는 이미지 스무딩 설정(Graphic.setImageSmoothingEnabled)을 따르고 밉맵은 쓰지 않는다. (유니티 RenderTexture 의 기본과 같다, 크게 줄여 그릴 것은 그 크기로 그리거나 RenderTarget.readImage 로 구워 쓴다)
// - 멀티샘플 타깃은 푼 텍스처를 읽는다. (RenderTarget.render 가 끝나며 푼다, 직접 bind 해서 그렸으면 resolve 를 부른다)
// - 러스트 판은 같은 것을 Image 로 준다. (Image::is_render_target_image 가 참)
//==============================================================================
/**
 * @example <caption>렌더 타깃을 스프라이트의 그림으로 쓰기</caption>
 * import { Engine, EngineConfiguration, Scene, Vector2, WorldNode, Sprite, RenderTarget } from "./build/vanilla.js";
 *
 * class MainScene extends Scene {
 * 	initialize(engine) {
 * 		super.initialize(engine);
 * 		const webGL2RenderingContext = engine.getGraphic().getWebGL2RenderingContext();
 * 		this.renderTarget = new RenderTarget(webGL2RenderingContext, 128, 128, true, { sampleCount: 4 });
 * 		const spriteNode = new WorldNode();
 * 		spriteNode.setContentSize(Vector2.create(128, 128));
 * 		spriteNode.setLocalPosition(Vector2.create(320, 180));
 * 		const sprite = spriteNode.addComponent(Sprite);
 * 		sprite.setImage(this.renderTarget.getColorImage());
 * 		this.getRoot().addChild(spriteNode);
 * 	}
 *
 * 	draw(graphic) {
 * 		this.renderTarget.render(graphic, (webGL2RenderingContext) => {
 * 			webGL2RenderingContext.clearColor(0.2, 0.4, 0.8, 1);
 * 			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT);
 * 		});
 * 		super.draw(graphic);
 * 	}
 * }
 *
 * const engineConfiguration = new EngineConfiguration();
 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
 * const engine = new Engine(engineConfiguration);
 * engine.run(new MainScene());
 */
export class RenderTargetImage extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { RenderTarget } */ #renderTarget;
	/** @private @type { number } */ #attachmentIndex;

	//==============================================================================
	// 생성. (RenderTarget.getColorImage 가 어태치먼트마다 하나 짓는다, 직접 짓지 않는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { RenderTarget } renderTarget 색 텍스처를 든 렌더 타깃.
	 * @param { number } attachmentIndex 컬러 어태치먼트 번호.
	 */
	constructor(renderTarget, attachmentIndex) {
		super();
		this.#renderTarget = renderTarget;
		this.#attachmentIndex = attachmentIndex;
	}

	//==============================================================================
	// 너비. (픽셀, 타깃의 지금 너비)
	//==============================================================================
	/**
	 * @returns { number } 너비. (픽셀, 타깃을 지웠으면 0)
	 */
	get width() {
		return this.#renderTarget.getWidth();
	}

	//==============================================================================
	// 높이. (픽셀, 타깃의 지금 높이)
	//==============================================================================
	/**
	 * @returns { number } 높이. (픽셀, 타깃을 지웠으면 0)
	 */
	get height() {
		return this.#renderTarget.getHeight();
	}

	//==============================================================================
	// 그림이 보는 렌더 타깃 반환.
	//==============================================================================
	/**
	 * @returns { RenderTarget } 렌더 타깃.
	 */
	getRenderTarget() {
		return this.#renderTarget;
	}

	//==============================================================================
	// 타깃의 지금 색 텍스처 반환. (크기를 바꾸면 새 텍스처다, 쥐어 두지 않고 쓸 때마다 꺼낸다)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 색 텍스처. (타깃을 지웠으면 null)
	 */
	getTexture() {
		return this.#renderTarget.getColorTexture(this.#attachmentIndex);
	}
}
