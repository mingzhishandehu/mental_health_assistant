package org.example.aispingboot.common;

import com.auth0.jwt.exceptions.JWTVerificationException;
import jakarta.validation.ConstraintViolationException;
import org.example.aispingboot.exception.BusinessException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.validation.BindException;
import org.springframework.validation.FieldError;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.ServletRequestBindingException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.time.format.DateTimeParseException;
import java.util.stream.Collectors;

@RestControllerAdvice
public class GlobarExceptionHandler {
    private static final Logger log = LoggerFactory.getLogger(GlobarExceptionHandler.class);

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<Result<?>> validation(MethodArgumentNotValidException exception) {
        String details = exception.getBindingResult().getFieldErrors().stream().map(FieldError::getDefaultMessage)
                .distinct().collect(Collectors.joining("，"));
        return error(HttpStatus.BAD_REQUEST, "400", details.isBlank() ? "参数错误" : details, null);
    }

    @ExceptionHandler({BindException.class, ConstraintViolationException.class, HandlerMethodValidationException.class,
            MethodArgumentTypeMismatchException.class, ServletRequestBindingException.class,
            HttpMessageNotReadableException.class, NumberFormatException.class, DateTimeParseException.class})
    public ResponseEntity<Result<?>> invalidParameter(Exception exception) {
        return error(HttpStatus.BAD_REQUEST, "400", "请求参数格式错误或缺少必要参数", null);
    }

    @ExceptionHandler({JWTVerificationException.class, AuthenticationException.class})
    public ResponseEntity<Result<?>> unauthorized(Exception exception) {
        ResultCode code = exception instanceof JWTVerificationException ? ResultCode.TOKEN_INVALID : ResultCode.ACCESS_UNAUTHORIZED;
        return error(HttpStatus.UNAUTHORIZED, code.getCode(), code.getMsg(), null);
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<Result<?>> forbidden(AccessDeniedException exception) {
        return error(HttpStatus.FORBIDDEN, ResultCode.TOKEN_ACCESS_FORBIDDEN.getCode(), "无权访问当前资源", null);
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<Result<?>> oversizedUpload(MaxUploadSizeExceededException exception) {
        return error(HttpStatus.PAYLOAD_TOO_LARGE, "413", "上传文件超过大小限制", null);
    }

    @ExceptionHandler(MultipartException.class)
    public ResponseEntity<Result<?>> invalidUpload(MultipartException exception) {
        return error(HttpStatus.BAD_REQUEST, "400", "上传文件格式错误，请重新选择文件", null);
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    public ResponseEntity<Result<?>> unsupportedContentType(HttpMediaTypeNotSupportedException exception) {
        return error(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "415", "不支持当前请求的数据类型", null);
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<Result<?>> unsupportedMethod(HttpRequestMethodNotSupportedException exception) {
        return error(HttpStatus.METHOD_NOT_ALLOWED, "405", "不支持当前请求方式", null);
    }

    @ExceptionHandler({NoHandlerFoundException.class, NoResourceFoundException.class})
    public ResponseEntity<Result<?>> notFound(Exception exception) {
        return error(HttpStatus.NOT_FOUND, "404", "请求的资源不存在", null);
    }

    /** 已有接口用 HTTP 200 和业务 code 表达业务失败。 */
    @ExceptionHandler(BusinessException.class)
    public ResponseEntity<Result<?>> business(BusinessException exception) {
        if ("429".equals(exception.getCode())) {
            String retryAfter = exception.getData() instanceof Number seconds ? String.valueOf(Math.max(1, seconds.longValue())) : "60";
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS).header("Retry-After", retryAfter)
                    .contentType(MediaType.APPLICATION_JSON).body(Result.error("429", exception.getMessage(), null));
        }
        return error(HttpStatus.OK, exception.getCode(), exception.getMessage(), exception.getData());
    }

    @ExceptionHandler(AsyncRequestNotUsableException.class)
    public void disconnected(AsyncRequestNotUsableException exception) {
        // 客户端已经断开，继续写响应会再次报错。
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Result<?>> systemError(Exception exception) {
        // 异常原文可能包含 SQL、文件路径、模型响应或用户内容，不回显这些内容。
        log.error("请求处理失败，exception={}", exception.getClass().getSimpleName());
        return error(HttpStatus.INTERNAL_SERVER_ERROR, ResultCode.SYSTEM_ERROR.getCode(), ResultCode.SYSTEM_ERROR.getMsg(), null);
    }

    private ResponseEntity<Result<?>> error(HttpStatus status, String code, String message, Object data) {
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_JSON).body(Result.error(code, message, data));
    }
}
