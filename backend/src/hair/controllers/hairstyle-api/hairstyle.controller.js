const hairstyleService = require("../../services/hairstyle-api/hairstyle.service");

exports.changeHairstyle = async (req, res) => {

    try {

        const result = await hairstyleService.changeHairstyle(req);

        res.json(result);

    } catch (error) {

        console.log(error.response?.data || error.message);

        res.status(500).json({
            success: false,
            error: error.response?.data || error.message
        });

    }

};