#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 0,
    "eligible": false
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Wei",
      "Zainab"
    ],
    "unknown_members": [
      "Hector"
    ]
  },
  "missing_information": [
    {
      "document": "social_security_letter",
      "member": "Hector"
    }
  ],
  "snap": {
    "eligible": "unknown",
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Zainab"
    ],
    "unknown_members": []
  }
}
EOF
