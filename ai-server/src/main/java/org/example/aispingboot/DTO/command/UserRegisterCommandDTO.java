package org.example.aispingboot.DTO.command;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.time.LocalDate;

@Data
public class UserRegisterCommandDTO {
//    {
//        "username": "string",
//            "email": "string",
//            "nickname": "string",
//            "phone": "string",
//            "password": "string",
//            "confirmPassword": "string",
//            "gender": 0,
//            "userType": 0
//    }

    @NotBlank(message = "用户名不能为空")
    @Size(max = 50, message = "用户名长度不能超过50位")
    private String username;

    @NotBlank(message = "邮箱不能为空")
    @Size(max = 100, message = "邮箱长度不能超过100个字符")
    private String email;
    @Size(max = 50, message = "昵称长度不能超过50个字符")
    private String nickname;
    @Size(max = 20, message = "手机号长度不能超过20个字符")
    private String phone;
    @NotBlank(message = "密码不能为空")
    @Size(min = 8, max = 64, message = "密码长度必须在8到64个字符之间")
    private String password;
    @NotBlank(message = "确认密码不能为空")
    private String confirmPassword;

    private Integer gender;
    private Integer userType = 1;
    private LocalDate birthday;

    @NotBlank(message = "请设置密保问题")
    @Size(max = 200, message = "密保问题不能超过200字")
    private String securityQuestion;

    @NotBlank(message = "请设置密保答案")
    @Size(max = 100, message = "密保答案不能超过100字")
    private String securityAnswer;
}
